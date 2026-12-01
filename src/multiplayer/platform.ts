// src/multiplayer/platform.ts — 工程内 Room SDK（Craft 11月10日协议）
// 全工程唯一 runtime-init / session-token-refresh / multiplayer-resume-failed 监听入口。

export interface RuntimeContext {
  api: string;
  token: string;
  app_id: string;
  player_id: string;
  player_name: string;
  version_id: string;
  room_context: string;
  resume_room_id: string;
}

export interface RoomListItem {
  room_id: string;
  title?: string;
  player_count?: number;
  max_players?: number;
  status?: string;
  game_mode?: string;
}

export interface RoomConnectTicket {
  host: string;
  port: number;
  room_id: string;
}

export interface RoomActionResult {
  result: string;
  message?: string;
  room_id?: string;
  version_id?: string;
  app_id?: string;
  connect?: RoomConnectTicket;
  items?: RoomListItem[];
  total?: number;
  [key: string]: unknown;
}

export interface RoomRequestError extends Error {
  data?: RoomActionResult;
  action?: string;
  status?: number;
  outerCode?: number;
  requestId?: string;
}

export type MultiplayerCheckResult =
  | { status: 'ready'; runtime: RuntimeContext }
  | { status: 'no-runtime'; reason: string }
  | { status: 'no-fixed-version'; reason: string }
  | { status: 'mode-unavailable'; reason: string; detail?: string }
  | { status: 'error'; reason: string; error?: RoomRequestError };

let ctx: RuntimeContext | null = null;
let parentOrigin: string | null = null;
const waiters = new Set<() => void>();
const resumeFailures = new Set<(message: string) => void>();
const runtimeListeners = new Set<() => void>();

export function getRuntimeSnapshot(): RuntimeContext | null {
  return ctx ? { ...ctx } : null;
}

export function onRuntimeChange(listener: () => void): () => void {
  runtimeListeners.add(listener);
  return () => runtimeListeners.delete(listener);
}

export function onResumeFailure(listener: (message: string) => void): () => void {
  resumeFailures.add(listener);
  return () => resumeFailures.delete(listener);
}

if (typeof window !== 'undefined') {
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window.parent) return;
    if (parentOrigin !== null && event.origin !== parentOrigin) return;
    const message = event.data as { type?: string; data?: Record<string, unknown> } | null;
    const d = message?.data;
    if (message?.type === 'runtime-init' && d) {
      const required = [d.api, d.token, d.app_id, d.player_id];
      if (!required.every((v) => typeof v === 'string' && v.length > 0)) return;
      const versionId = String(d.version_id || '');
      // 同一页面的版本和身份必须固定；切换版本需要重新加载页面。
      if (ctx && (ctx.version_id !== versionId || ctx.player_id !== d.player_id || ctx.app_id !== d.app_id)) {
        return;
      }
      parentOrigin = event.origin;
      ctx = {
        api: String(d.api).replace(/\/+$/, ''),
        token: String(d.token),
        app_id: String(d.app_id),
        player_id: String(d.player_id),
        player_name: String(d.player_name || ''),
        version_id: versionId,
        room_context: String(d.room_context || ''),
        resume_room_id: String(d.resume_room_id || ''),
      };
      for (const notify of waiters) notify();
      waiters.clear();
      for (const notify of runtimeListeners) notify();
    } else if (
      message?.type === 'session-token-refresh' &&
      ctx &&
      d?.version_id === ctx.version_id &&
      typeof d.token === 'string' &&
      d.token
    ) {
      ctx.token = d.token;
      if (typeof d.room_context === 'string' && d.room_context) {
        ctx.room_context = d.room_context;
      }
      for (const notify of runtimeListeners) notify();
    } else if (message?.type === 'multiplayer-resume-failed') {
      const msg = String(d?.message || '无法恢复原房');
      for (const notify of resumeFailures) notify(msg);
    }
  });
}

export async function getRuntime(timeoutMs = 2500): Promise<RuntimeContext> {
  if (!ctx) {
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(() => {
        waiters.delete(done);
        reject(new Error('当前为本地预览环境，未检测到 Craft 平台固定版本会话'));
      }, timeoutMs);
      waiters.add(done);
    });
  }
  return ctx!;
}

export async function resumeOriginalRoom(original: { version_id?: string; room_id?: string }): Promise<void> {
  await getRuntime();
  if (!original?.version_id || !original?.room_id) {
    throw new Error('无法确认原房版本，请先退出原房');
  }
  window.parent.postMessage(
    {
      type: 'multiplayer-resume-version',
      data: { version_id: original.version_id, room_id: original.room_id },
    },
    parentOrigin === 'null' || !parentOrigin ? '*' : parentOrigin,
  );
}

async function post(action: string, body: Record<string, unknown>): Promise<RoomActionResult> {
  const c = await getRuntime();
  const response = await fetch(`${c.api}/api/room/${action}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${c.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ...body, app_id: c.app_id }),
  });
  const envelope = (await response.json().catch(() => null)) as {
    code?: number;
    message?: string;
    request_id?: string;
    data?: RoomActionResult;
  } | null;

  if (!response.ok || !envelope || envelope.code !== 0) {
    throw Object.assign(new Error(envelope?.message || `平台请求失败：${response.status}`), {
      data: envelope?.data,
      action,
      status: response.status,
      outerCode: envelope?.code,
      requestId: envelope?.request_id,
    }) as RoomRequestError;
  }
  const data = envelope.data;
  if (!data || data.result !== 'OK') {
    throw Object.assign(new Error(data?.message || '房间请求失败'), {
      data,
      action,
      status: response.status,
      outerCode: envelope.code,
      requestId: envelope.request_id,
    }) as RoomRequestError;
  }
  return data;
}

let contextRequest: Promise<string> | null = null;

async function ensureRoomContext(force = false): Promise<string> {
  const c = await getRuntime();
  if (!c.version_id) throw new Error('请打包并打开固定版本试玩');
  if (force) c.room_context = '';
  if (c.room_context) return c.room_context;
  if (!contextRequest) {
    contextRequest = post('runtime-context', { version_id: c.version_id })
      .then((data) => {
        if (data.version_id !== c.version_id || typeof data.room_context !== 'string' || !data.room_context) {
          throw new Error('联机版本凭据无效');
        }
        c.room_context = data.room_context;
        return c.room_context;
      })
      .finally(() => {
        contextRequest = null;
      });
  }
  return contextRequest;
}

export async function roomCall(action: string, body: Record<string, unknown> = {}): Promise<RoomActionResult> {
  const c = await getRuntime();
  for (let attempt = 0; attempt < 2; attempt++) {
    const room_context = await ensureRoomContext(attempt === 1);
    try {
      return await post(action, { ...body, version_id: c.version_id, room_context });
    } catch (error) {
      const err = error as RoomRequestError;
      if (attempt !== 0 || err.data?.result !== 'FORBIDDEN') throw err;
    }
  }
  throw new Error('房间请求重试失败');
}

export const createRoom = (game_mode: string, title?: string): Promise<RoomActionResult> =>
  roomCall('create', title ? { game_mode, title } : { game_mode });

export async function listRooms(game_mode: string): Promise<{ items: RoomListItem[]; total: number }> {
  const res = await roomCall('list', { game_mode });
  const items = res.items;
  if (!Array.isArray(items) || items.some((item) => typeof item?.room_id !== 'string' || !item.room_id)) {
    throw new Error('房间列表响应格式无效');
  }
  return { items, total: typeof res.total === 'number' ? res.total : items.length };
}

export const joinRoom = (room_id: string): Promise<RoomActionResult> => roomCall('join', { room_id });
export const describeRoom = (room_id: string): Promise<RoomActionResult> => roomCall('describe', { room_id });
export const listGameModes = (): Promise<RoomActionResult> => roomCall('list-gamemodes');
export const leaveRoom = (room_id: string): Promise<RoomActionResult> => post('leave', { room_id });

export async function checkMultiplayer(
  mode: string,
  roomType: string,
  maxPlayers: number,
): Promise<MultiplayerCheckResult> {
  let runtime: RuntimeContext;
  try {
    runtime = await getRuntime(1800);
  } catch (err) {
    return {
      status: 'no-runtime',
      reason: err instanceof Error ? err.message : '当前非固定版本试玩环境，请打包并打开固定版本试玩',
    };
  }
  if (!runtime.version_id) {
    return { status: 'no-fixed-version', reason: '请打包并打开固定版本试玩' };
  }
  try {
    const res = await listGameModes();
    const list = Array.isArray(res.items) ? (res.items as unknown as Array<Record<string, unknown>>) : [];
    const entry = list.find((item) => item.game_mode === mode);
    if (!entry || entry.room_type !== roomType || entry.max_players !== maxPlayers) {
      return {
        status: 'mode-unavailable',
        reason: '当前固定版本联机模式尚未准备完成，请稍后重试',
        detail: entry
          ? `mode=${String(entry.game_mode)}, room_type=${String(entry.room_type)}, max=${String(entry.max_players)}`
          : `未找到模式 ${mode}`,
      };
    }
    return { status: 'ready', runtime };
  } catch (err) {
    const reqErr = err as RoomRequestError;
    return {
      status: 'error',
      reason: reqErr.message || '联机环境检查失败，请稍后重试',
      error: reqErr,
    };
  }
}
