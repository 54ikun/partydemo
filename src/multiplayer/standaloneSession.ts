import { Client, type Room } from '@colyseus/sdk';
import type { OnlineLobbySnapshot } from './onlinePartySystem';
import type { BoardTrialState as NetworkBoardState } from '../domain/network-board.mjs';

export interface MatchFinal {
  generation: number; reason: 'goblets' | 'rounds'; winnerId: string; completedRounds: number;
  standings: { id: string; slot: number; name: string; goblets: number; keys: number; telemetry: import('../domain/board-rewards.mjs').Telemetry }[];
  awards: { id: string; title: string; desc: string; winnerIds: string[]; statValue: number }[];
}

export interface BoardPreparation {
  board: NetworkBoardState;
  generation: number;
  map: string;
  deadline: number;
  players: Record<string, 'loading' | 'ready'>;
}

export interface StandaloneSnapshot {
  final?: MatchFinal | null;
  protocolVersion: 1;
  revision: number;
  rules: unknown;
  hostSessionId: string;
  players: Record<string, {
    uid: string; name: string; slot: number; bot: boolean; difficulty: number;
    look: unknown; ready: boolean; online: boolean; hp: number; keys: number;
    goblets: number; nodeId: number;
  }>;
  chat: { name: string; text: string }[];
  minigame?: import('../domain/network-minigame.mjs').NetworkMinigame | null;
  board?: NetworkBoardState | null;
  preparation?: BoardPreparation | null;
  trialGeneration?: number;
  notice?: string;
}

type LobbyState = Omit<OnlineLobbySnapshot, 'connectedRoom'>;

export class StandaloneSession {
  private readonly client: Client;
  private readonly httpEndpoint: string;
  private room: Room | null = null;
  private generation = 0;
  private identity: { playerId: string; recoveryToken: string } | null = null;
  private recovering = false;
  private retryTimer: number | null = null;
  private retryWake: (() => void) | null = null;
  private readonly foreground = () => {
    if (document.visibilityState === 'visible') this.room?.send('request_snapshot');
  };
  private revision = -1;
  private lastNotice = '';
  private sequence = 0;
  private disposed = false;
  private lobbyOpen = false;
  private timer: number | null = null;
  private checking: Promise<void> | null = null;
  private listing = false;
  private readonly requests = new Set<AbortController>();
  private readonly state: LobbyState = {
    checkStatus: 'idle', statusMessage: '尚未检查独立大厅服务', busyAction: '',
    rooms: [], listLoaded: false, listError: '', activeLobbyRoomId: '',
    disconnectedRoomId: '', alreadyInRoom: null, diagnostic: null, playerName: '海盗船长',
  };

  public onChange: (() => void) | null = null;
  public onToast: ((text: string, tone: 'info' | 'good' | 'danger' | 'gold') => void) | null = null;
  public onSnapshot: ((snapshot: StandaloneSnapshot | null, roomId: string, sessionId: string) => void) | null = null;

  constructor() {
    document.addEventListener('visibilitychange', this.foreground);
    const endpoint = new URL(import.meta.env.VITE_COLYSEUS_ENDPOINT || '/network', location.href);
    endpoint.protocol = endpoint.protocol === 'https:' || endpoint.protocol === 'wss:' ? 'wss:' : 'ws:';
    this.client = new Client(endpoint.href.replace(/\/$/, ''));
    endpoint.protocol = endpoint.protocol === 'wss:' ? 'https:' : 'http:';
    this.httpEndpoint = endpoint.href.replace(/\/$/, '');
  }

  public getSnapshot(): LobbyState {
    return { ...this.state, connectionState: this.room ? 'connected' : this.recovering ? 'recovering' : this.state.disconnectedRoomId ? 'disconnected' : 'idle', rooms: this.state.rooms.map(room => ({ ...room })) };
  }

  private emit(): void { if (!this.disposed) this.onChange?.(); }

  private async getJson(path: string): Promise<unknown> {
    const controller = new AbortController();
    this.requests.add(controller);
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(`${this.httpEndpoint}${path}`, { signal: controller.signal });
      if (!response.ok) throw new Error(`大厅服务请求失败（HTTP ${response.status}）`);
      return await response.json();
    } finally {
      window.clearTimeout(timer);
      this.requests.delete(controller);
    }
  }

  public openLobby(): void {
    if (this.disposed) return;
    this.lobbyOpen = true;
    if (!this.room && !this.state.disconnectedRoomId) void this.refreshCheck();
  }

  public closeLobby(): void {
    this.lobbyOpen = false;
    this.stopPolling();
  }

  public refreshCheck(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.checking) return this.checking;
    this.state.checkStatus = 'checking';
    this.state.statusMessage = '正在检查独立大厅服务...';
    this.emit();
    this.checking = (async () => {
      try {
        const health = await this.getJson('/health') as { ok?: boolean; protocolVersion?: number };
        if (this.disposed) return;
        if (!health.ok || health.protocolVersion !== 1) throw new Error('大厅服务协议不兼容，请检查服务端版本');
        this.state.checkStatus = 'ready';
        this.state.statusMessage = this.room ? '已连接独立大厅；第二阶段仅支持棋盘移动实验，不结算格子、道具或小游戏，不提供完整联机对局' : '独立大厅已就绪；支持大厅与第二阶段棋盘移动实验，不结算格子、道具或小游戏，不提供完整联机对局';
        await this.refreshRoomList();
        this.startPolling();
      } catch (error) {
        if (this.disposed) return;
        this.state.checkStatus = 'error';
        this.state.statusMessage = `独立大厅不可用：${error instanceof Error ? error.message : '请检查网络和服务端'}`;
        this.stopPolling();
      } finally {
        this.checking = null;
        this.emit();
      }
    })();
    return this.checking;
  }

  public async refreshRoomList(): Promise<void> {
    if (this.disposed || this.listing || this.room || this.state.checkStatus !== 'ready') return;
    this.listing = true;
    try {
      const rooms = ((await this.getJson('/rooms')) as { rooms: RoomListing[] }).rooms;
      if (this.disposed) return;
      if (!Array.isArray(rooms)) throw new Error('大厅列表响应格式错误');
      this.state.rooms = rooms.map(room => ({
        room_id: room.roomId, title: room.metadata?.title || '海盗派对房',
        player_count: room.clients, max_players: room.maxClients, game_mode: 'party',
      }));
      this.state.listLoaded = true;
      this.state.listError = '';
    } catch (error) {
      if (this.disposed) return;
      this.state.listLoaded = false;
      this.state.listError = error instanceof Error ? error.message : '获取房间列表失败';
    } finally {
      this.listing = false;
      this.emit();
    }
  }

  public async connect(roomId?: string, recoveryToken?: string): Promise<void> {
    if (this.disposed || this.room || this.state.busyAction || (this.recovering && !recoveryToken) || this.state.checkStatus !== 'ready') return;
    const generation = ++this.generation;
    this.state.busyAction = roomId ? 'joining' : 'creating';
    this.state.statusMessage = recoveryToken ? '正在恢复连接，可手动退出...' : roomId ? '正在加入独立大厅...' : '正在创建独立大厅...';
    this.emit();
    try {
      if (!recoveryToken) { this.identity = null; this.lastNotice = ''; }
      const options = { protocolVersion: 1, name: this.state.playerName, ...(recoveryToken ? { recoveryToken } : {}) };
      const room = roomId ? await this.client.joinById(roomId, options) : await this.client.create('party', options);
      if (this.disposed || generation !== this.generation) {
        await room.leave().catch(() => undefined);
        return;
      }
      room.reconnection.enabled = false;
      this.room = room;
      this.revision = -1;
      this.sequence = 0;
      this.stopPolling();
      this.state.activeLobbyRoomId = room.roomId;
      this.state.disconnectedRoomId = '';
      this.state.statusMessage = '已连接独立大厅；第二阶段仅支持棋盘移动实验，不结算格子、道具或小游戏，不提供完整联机对局';
      const current = () => !this.disposed && this.room === room && generation === this.generation;
      room.onMessage('identity', (identity: { playerId: string; recoveryToken: string }) => {
        if (current()) this.identity = identity;
      });
      room.onMessage('snapshot', (snapshot: StandaloneSnapshot) => {
        if (!current() || !this.identity) return;
        if (snapshot.protocolVersion !== 1) {
          this.onToast?.('大厅快照协议不兼容，请退出并更新客户端', 'danger');
          return;
        }
        if (!Number.isInteger(snapshot.revision) || snapshot.revision <= this.revision) return;
        this.revision = snapshot.revision;
        if (snapshot.notice && snapshot.notice !== this.lastNotice) this.onToast?.(snapshot.notice, 'info');
        this.lastNotice = snapshot.notice || '';
        this.onSnapshot?.(snapshot, room.roomId, this.identity?.playerId ?? room.sessionId);
        this.emit();
      });
      room.onMessage('command_result', (result: { sequence: number; ok: boolean; error?: string }) => {
        if (!current() || result.ok) return;
        const errors: Record<string, string> = {
          MATCH_NOT_IMPLEMENTED: '尚未实现完整联机对局，不能开始比赛；第二阶段仅支持棋盘移动实验，不结算格子、道具或小游戏。',
          TRIAL_REQUIRES_HUMANS: '棋盘移动实验需要至少两名已入座的真人玩家，请移除 AI 玩家并等待真人加入。',
          TRIAL_ALREADY_RUNNING: '棋盘移动实验已经开始，不能重复启动。',
          TRIAL_BOARD_MODE_ONLY: '棋盘移动实验仅支持棋盘模式，请由房主先修改大厅规则。',
          HOST_ONLY: '仅房主可以执行此操作。',
        };
        const message = errors[result.error || ''] || `大厅操作失败：${result.error || '未知错误'}`;
        // 业务拒绝通过toast呈现，不覆盖传输连接状态；取消后的迟到ready是正常竞态。
        if (result.error === 'STALE_LOAD_GENERATION') return;
        this.onToast?.(message, 'danger');
        this.emit();
      });
      room.onError((_code, message) => {
        if (!current()) return;
        this.onToast?.(`大厅连接错误：${message || '请检查网络'}`, 'danger');
      });
      room.onLeave((code) => {
        if (!current()) return;
        this.room = null;
        this.state.activeLobbyRoomId = '';
        this.state.disconnectedRoomId = room.roomId;
        if (code === 4001) {
          this.identity = null;
          this.state.statusMessage = '身份已由另一连接接管，请手动退出。';
          this.onSnapshot?.(null, '', '');
          this.emit();
          return;
        }
        this.state.statusMessage = '连接中断，席位最多保留60秒；正在自动恢复，可手动退出。';
        this.onToast?.(this.state.statusMessage, 'danger');
        this.emit();
        void this.recover(room.roomId);
      });
      room.send('request_snapshot');
      this.onToast?.('已进入独立联机大厅', 'good');
    } catch (error) {
      if (this.disposed || generation !== this.generation) return;
      if (!recoveryToken && roomId && this.state.disconnectedRoomId === roomId) {
        this.state.disconnectedRoomId = '';
        this.state.activeLobbyRoomId = '';
      }
      this.startPolling();
      const detail = error instanceof Error ? error.message : '';
      if (recoveryToken && /RECOVERY_EXPIRED|not found/i.test(detail)) {
        this.identity = null;
        this.onSnapshot?.(null, '', '');
      }
      this.state.statusMessage = /TRIAL_ALREADY_RUNNING/.test(detail) ? '房间正在准备或实验中，暂不能加入。'
        : /LOBBY_FULL|full/i.test(detail) ? '房间已满员（含短断线保留席位）。'
        : /not found|not available|invalid room/i.test(detail) ? '房间已失效或不存在，请检查完整定位码。'
        : /RECOVERY_EXPIRED/.test(detail) ? '恢复凭据已失效，请退出后重新加入。'
        : detail || '连接独立大厅失败';
      this.onToast?.(this.state.statusMessage, 'danger');
    } finally {
      if (!this.disposed && generation === this.generation) {
        this.state.busyAction = '';
        this.emit();
      }
    }
  }

  private async recover(roomId: string): Promise<void> {
    if (this.recovering || !this.identity) return;
    this.recovering = true;
    const token = this.identity.recoveryToken;
    const started = Date.now();
    for (let attempt = 0; attempt < 9 && Date.now() - started < 55_000; attempt++) {
      if (this.disposed || this.identity?.recoveryToken !== token || this.room) break;
      this.state.statusMessage = `正在恢复连接（第${attempt + 1}/9次），可手动退出；席位保留最多60秒。`;
      this.emit();
      await new Promise<void>(resolve => {
        this.retryWake = resolve;
        this.retryTimer = window.setTimeout(resolve, Math.min(500 * 2 ** attempt, 8000));
      });
      this.retryWake = null;
      this.retryTimer = null;
      if (this.disposed || this.identity?.recoveryToken !== token) break;
      await this.connect(roomId, token);
      if (this.room) break;
    }
    this.recovering = false;
    if (!this.room && !this.disposed && this.identity?.recoveryToken === token) {
      this.state.statusMessage = '自动恢复已停止，席位可能已过期，请手动退出后重新加入。';
      this.onSnapshot?.(null, '', '');
    }
    this.emit();
  }

  public async reconnect(): Promise<void> {
    if (this.recovering || !this.identity || !this.state.disconnectedRoomId) return;
    await this.recover(this.state.disconnectedRoomId);
  }

  public send(type: string, payload: unknown = {}): void {
    if (this.disposed || !this.room) return;
    this.room.send('command', { protocolVersion: 1, sequence: ++this.sequence, type, payload });
  }

  public async leave(): Promise<void> {
    if (this.disposed || this.state.busyAction === 'leaving') return;
    const generation = ++this.generation;
    const recovery = this.identity;
    const recoveryRoomId = this.state.disconnectedRoomId;
    this.identity = null;
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
    this.retryWake?.();
    const room = this.room;
    this.room = null;
    this.state.busyAction = 'leaving';
    this.state.activeLobbyRoomId = '';
    this.state.disconnectedRoomId = '';
    this.onSnapshot?.(null, '', '');
    this.emit();
    try {
      if (room) await room.leave();
      else if (recovery && recoveryRoomId) {
        const resumed = await this.client.joinById(recoveryRoomId, { protocolVersion: 1, recoveryToken: recovery.recoveryToken });
        resumed.reconnection.enabled = false;
        await resumed.leave();
      }
      if (!this.disposed) this.state.statusMessage = '已退出独立大厅';
    } catch {
      if (!this.disposed) this.state.statusMessage = '本地已退出，当前网络无法通知服务端；保留席位将在断线检测后最多60秒释放';
    } finally {
      if (!this.disposed && generation === this.generation) {
        this.state.busyAction = '';
        this.startPolling();
        void this.refreshRoomList();
        this.emit();
      }
    }
  }

  private startPolling(): void {
    if (this.disposed || !this.lobbyOpen || this.room || this.timer !== null || this.state.checkStatus !== 'ready') return;
    this.timer = window.setInterval(() => { void this.refreshRoomList(); }, 5000);
  }

  private stopPolling(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.identity = null;
    document.removeEventListener('visibilitychange', this.foreground);
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
    this.retryWake?.();
    ++this.generation;
    this.stopPolling();
    for (const request of this.requests) request.abort();
    const room = this.room;
    this.room = null;
    void room?.leave().catch(() => undefined);
    this.onChange = null;
    this.onToast = null;
    this.onSnapshot = null;
  }
}

interface RoomListing {
  roomId: string;
  clients: number;
  maxClients: number;
  metadata?: { title?: string };
}
