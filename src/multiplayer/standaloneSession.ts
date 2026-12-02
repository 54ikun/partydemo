import { Client, type Room } from '@colyseus/sdk';
import type { OnlineLobbySnapshot } from './onlinePartySystem';
import type { BoardTrialState as NetworkBoardState } from '../domain/network-board.mjs';

export interface StandaloneSnapshot {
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
  board?: NetworkBoardState | null;
}

type LobbyState = Omit<OnlineLobbySnapshot, 'connectedRoom'>;

export class StandaloneSession {
  private readonly client: Client;
  private readonly httpEndpoint: string;
  private room: Room | null = null;
  private generation = 0;
  private revision = -1;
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
    const endpoint = new URL(import.meta.env.VITE_COLYSEUS_ENDPOINT || '/network', location.href);
    endpoint.protocol = endpoint.protocol === 'https:' || endpoint.protocol === 'wss:' ? 'wss:' : 'ws:';
    this.client = new Client(endpoint.href.replace(/\/$/, ''));
    endpoint.protocol = endpoint.protocol === 'wss:' ? 'https:' : 'http:';
    this.httpEndpoint = endpoint.href.replace(/\/$/, '');
  }

  public getSnapshot(): LobbyState {
    return { ...this.state, rooms: this.state.rooms.map(room => ({ ...room })) };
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
    void this.refreshCheck();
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

  public async connect(roomId?: string): Promise<void> {
    if (this.disposed || this.room || this.state.busyAction || this.state.checkStatus !== 'ready') return;
    const generation = ++this.generation;
    this.state.busyAction = roomId ? 'joining' : 'creating';
    this.state.statusMessage = roomId ? '正在加入独立大厅...' : '正在创建独立大厅...';
    this.emit();
    try {
      const options = { protocolVersion: 1, name: this.state.playerName };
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
      room.onMessage('snapshot', (snapshot: StandaloneSnapshot) => {
        if (!current()) return;
        if (snapshot.protocolVersion !== 1) {
          this.onToast?.('大厅快照协议不兼容，请退出并更新客户端', 'danger');
          return;
        }
        if (!Number.isInteger(snapshot.revision) || snapshot.revision <= this.revision) return;
        this.revision = snapshot.revision;
        this.onSnapshot?.(snapshot, room.roomId, room.sessionId);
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
        this.state.statusMessage = message;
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
        this.state.statusMessage = `连接已断开（${code}），原席位不保留；请重新加入房间，不会恢复原身份或席位。`;
        this.onSnapshot?.(null, '', '');
        this.onToast?.(this.state.statusMessage, 'danger');
        this.startPolling();
        this.emit();
      });
      room.send('request_snapshot');
      this.onToast?.('已进入独立联机大厅', 'good');
    } catch (error) {
      if (this.disposed || generation !== this.generation) return;
      if (roomId && this.state.disconnectedRoomId === roomId) {
        this.state.disconnectedRoomId = '';
        this.state.activeLobbyRoomId = '';
      }
      this.startPolling();
      this.state.statusMessage = error instanceof Error ? error.message : '连接独立大厅失败';
      this.onToast?.(this.state.statusMessage, 'danger');
    } finally {
      if (!this.disposed && generation === this.generation) {
        this.state.busyAction = '';
        this.emit();
      }
    }
  }

  public send(type: string, payload: unknown = {}): void {
    if (this.disposed || !this.room) return;
    this.room.send('command', { protocolVersion: 1, sequence: ++this.sequence, type, payload });
  }

  public async leave(): Promise<void> {
    if (this.disposed || this.state.busyAction === 'leaving') return;
    const generation = ++this.generation;
    const room = this.room;
    this.room = null;
    this.state.busyAction = 'leaving';
    this.state.activeLobbyRoomId = '';
    this.state.disconnectedRoomId = '';
    this.onSnapshot?.(null, '', '');
    this.emit();
    try {
      await room?.leave();
      if (!this.disposed) this.state.statusMessage = '已退出独立大厅';
    } catch {
      if (!this.disposed) this.state.statusMessage = '本地连接已关闭；服务端将于断线检测后释放席位';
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
