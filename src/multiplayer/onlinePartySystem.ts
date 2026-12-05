import { normalizeLook, normalizeRules, type PartyRules } from '../../ds/lobby-rules.mjs';
import type { PartySeat } from '../game/lobbyState';
import type { BoardTrialState as NetworkBoardState } from '../domain/network-board.mjs';
// src/multiplayer/onlinePartySystem.ts — 海盗派对联机大厅与 DS 状态同步业务 System
import { getStateCallbacks, type Room } from '@colyseus/sdk';
import { connectDS } from './multiplayer';
import { StandaloneSession, type StandaloneSnapshot, type BoardPreparation } from './standaloneSession';
import {
  checkMultiplayer,
  createRoom,
  getRuntimeSnapshot,
  joinRoom,
  leaveRoom,
  listRooms,
  onResumeFailure,
  onRuntimeChange,
  resumeOriginalRoom,
  type RoomListItem,
  type RoomRequestError,
} from './platform';

const GAME_MODE = 'party';
const ROOM_TYPE = 'pummel';
const MAX_PLAYERS = 8;

export type LobbyCheckStatus = 'idle' | 'checking' | 'ready' | 'no-fixed-version' | 'unavailable' | 'error';

export interface OnlinePlayerView extends PartySeat {
  sessionId: string;
  uid: string;
  name: string;
  slot: number;
  ready: boolean;
  online: boolean;
  hp: number;
  keys: number;
  goblets: number;
  nodeId: number;
  isSelf: boolean;
}

export interface OnlineRoomView {
  lobbyRoomId: string;
  dsSessionId: string;
  phase: 'lobby' | 'playing' | 'finished';
  round: number;
  maxRounds: number;
  targetGoblets: number;
  turnSessionId: string;
  chestNodeId: number;
  lastEvent: string;
  winnerSessionId: string;
  winnerName: string;
  finished: boolean;
  players: OnlinePlayerView[];
  isHost: boolean;
  isMyTurn: boolean;
  rules: PartyRules;
  chat: {name:string;text:string}[];
  miniPhase: string;
  miniHit: boolean;
  miniKind: string;
  miniTarget: number;
  final?: import('./standaloneSession').MatchFinal | null;
  minigame?: import('../domain/network-minigame.mjs').NetworkMinigame | null;
  board?: NetworkBoardState | null;
  preparation?: BoardPreparation | null;
  trialGeneration?: number;
  notice?: string;
}

export interface DiagnosticSummary {
  action: string;
  status?: number;
  result?: string;
  requestId?: string;
  versionId?: string;
  message: string;
}

export interface AlreadyInRoomConflict {
  roomId: string;
  versionId: string;
  message: string;
}

export interface OnlineLobbySnapshot {
  connectionState?: 'idle' | 'connected' | 'recovering' | 'disconnected';
  checkStatus: LobbyCheckStatus;
  statusMessage: string;
  busyAction: '' | 'creating' | 'joining' | 'leaving' | 'reconnecting';
  rooms: RoomListItem[];
  listLoaded: boolean;
  listError: string;
  activeLobbyRoomId: string;
  disconnectedRoomId: string;
  alreadyInRoom: AlreadyInRoomConflict | null;
  diagnostic: DiagnosticSummary | null;
  connectedRoom: OnlineRoomView | null;
  playerName: string;
}

interface RawPartyPlayer {
  bot: boolean;
  difficulty: number;
  look: string;
  uid: string;
  name: string;
  slot: number;
  ready: boolean;
  online: boolean;
  hp: number;
  keys: number;
  goblets: number;
  nodeId: number;
}

interface RawPartyState {
  rules: string;
  hostSessionId: string;
  chat: string;
  miniPhase: string;
  miniHits: string;
  miniKind: string;
  miniTarget: number;
  players: {
    forEach(cb: (value: RawPartyPlayer, key: string) => void): void;
  };
  phase: string;
  round: number;
  maxRounds: number;
  targetGoblets: number;
  turnSessionId: string;
  chestNodeId: number;
  lastEvent: string;
  winnerSessionId: string;
  winnerName: string;
  finished: boolean;
}

function parseRoomJson(raw: string | undefined): unknown {
  try { return JSON.parse(raw ?? "null"); } catch { return null; }
}

export class OnlinePartySystem {
  private checkStatus: LobbyCheckStatus = 'idle';
  private statusMessage = '尚未检查联机环境';
  private busyAction: OnlineLobbySnapshot['busyAction'] = '';
  private rooms: RoomListItem[] = [];
  private listLoaded = false;
  private listError = '';
  private activeLobbyRoomId = '';
  private disconnectedRoomId = '';
  private alreadyInRoom: AlreadyInRoomConflict | null = null;
  private diagnostic: DiagnosticSummary | null = null;

  private dsRoom: Room<unknown, RawPartyState> | null = null;
  private roomView: OnlineRoomView | null = null;
  private leavingVoluntarily = false;

  private checkPromise: Promise<void> | null = null;
  private checkGeneration = 0;
  private pollTimer: number | null = null;
  private lobbyOpen = false;
  private disposed = false;

  private readonly unsubRuntime: () => void;
  private readonly unsubResumeFail: () => void;

  public onChange: (() => void) | null = null;
  public onToast: ((text: string, tone: 'info' | 'good' | 'danger' | 'gold') => void) | null = null;
  public onConnectionLost: (() => void) | null = null;
  public onRoomStateSync: ((view: OnlineRoomView | null) => void) | null = null;

  private readonly standalone: StandaloneSession | null;

  constructor() {
    this.standalone = import.meta.env.VITE_ENABLE_CRAFT_ONLINE === 'true' ? null : new StandaloneSession();
    if (this.standalone) {
      this.unsubRuntime = () => {};
      this.unsubResumeFail = () => {};
      this.standalone.onChange = () => {
        if (this.standalone?.getSnapshot().connectionState !== 'connected') this.onConnectionLost?.();
        this.emitChange();
      };
      this.standalone.onToast = (text, tone) => this.onToast?.(text, tone);
      this.standalone.onSnapshot = (snapshot, roomId, sessionId) => this.rebuildStandaloneView(snapshot, roomId, sessionId);
      return;
    }
    this.unsubRuntime = onRuntimeChange(() => {
      if (this.disposed) return;
      if (this.lobbyOpen && !this.dsRoom) {
        void this.refreshCheck();
      } else {
        this.emitChange();
      }
    });
    this.unsubResumeFail = onResumeFailure((message) => {
      if (this.disposed) return;
      this.statusMessage = message;
      this.onToast?.(message, 'danger');
      this.emitChange();
    });
  }

  public getSnapshot(): OnlineLobbySnapshot {
    if (this.standalone) return {
      ...this.standalone.getSnapshot(),
      connectedRoom: this.standalone.getSnapshot().connectionState === 'connected' && this.roomView ? { ...this.roomView, players: this.roomView.players.map(player => ({ ...player })) } : null,
    };
    const rt = getRuntimeSnapshot();
    return {
      checkStatus: this.checkStatus,
      statusMessage: this.statusMessage,
      busyAction: this.busyAction,
      rooms: [...this.rooms],
      listLoaded: this.listLoaded,
      listError: this.listError,
      activeLobbyRoomId: this.activeLobbyRoomId,
      disconnectedRoomId: this.disconnectedRoomId,
      alreadyInRoom: this.alreadyInRoom ? { ...this.alreadyInRoom } : null,
      diagnostic: this.diagnostic ? { ...this.diagnostic } : null,
      connectedRoom: this.roomView
        ? { ...this.roomView, players: this.roomView.players.map((p) => ({ ...p })) }
        : null,
      playerName: rt?.player_name || '',
    };
  }

  public openLobby(): void {
    if (this.standalone) return this.standalone.openLobby();
    this.lobbyOpen = true;
    void this.refreshCheck();
  }

  public closeLobby(): void {
    if (this.standalone) return this.standalone.closeLobby();
    this.lobbyOpen = false;
    this.stopPolling();
  }

  public async refreshCheck(): Promise<void> {
    if (this.standalone) return this.standalone.refreshCheck();
    if (this.checkPromise) return this.checkPromise;
    const gen = ++this.checkGeneration;
    this.checkStatus = 'checking';
    this.statusMessage = '正在检测 Craft 联机版本与房间服务...';
    this.diagnostic = null;
    this.emitChange();

    const task = (async () => {
      const res = await checkMultiplayer(GAME_MODE, ROOM_TYPE, MAX_PLAYERS);
      if (this.disposed || gen !== this.checkGeneration) return;

      if (res.status === 'ready') {
        this.checkStatus = 'ready';
        this.statusMessage = `联机已就绪 · 玩家 ${res.runtime.player_name || '海盗船长'}（最多 ${MAX_PLAYERS} 人同房）`;
        this.emitChange();

        // 若父页带有原房恢复 ID，自动尝试恢复加入
        if (res.runtime.resume_room_id && !this.dsRoom && !this.activeLobbyRoomId) {
          void this.joinExistingRoom(res.runtime.resume_room_id);
        } else {
          await this.refreshRoomList();
          this.startPolling();
        }
      } else if (res.status === 'no-runtime' || res.status === 'no-fixed-version') {
        this.checkStatus = 'no-fixed-version';
        this.statusMessage = '请打包并打开固定版本试玩（本地实时预览仅支持单人/AI 派对模式）';
        this.stopPolling();
        this.emitChange();
      } else if (res.status === 'mode-unavailable') {
        this.checkStatus = 'unavailable';
        this.statusMessage = res.reason;
        this.diagnostic = {
          action: 'list-gamemodes',
          versionId: getRuntimeSnapshot()?.version_id,
          message: res.detail || res.reason,
        };
        this.stopPolling();
        this.emitChange();
      } else {
        this.checkStatus = 'error';
        this.statusMessage = res.reason;
        this.captureDiagnostic(res.error, 'list-gamemodes');
        this.stopPolling();
        this.emitChange();
      }
    })().finally(() => {
      this.checkPromise = null;
    });

    this.checkPromise = task;
    return task;
  }

  public async refreshRoomList(): Promise<void> {
    if (this.standalone) return this.standalone.refreshRoomList();
    if (this.checkStatus !== 'ready' || this.dsRoom) return;
    try {
      const { items } = await listRooms(GAME_MODE);
      if (this.disposed) return;
      this.rooms = items;
      this.listLoaded = true;
      this.listError = '';
      this.emitChange();
    } catch (err) {
      if (this.disposed) return;
      const reqErr = err as RoomRequestError;
      this.listLoaded = false;
      this.listError = reqErr.message || '获取房间列表失败';
      this.captureDiagnostic(reqErr, 'list');
      this.emitChange();
    }
  }

  public async createNewRoom(): Promise<void> {
    if (this.standalone) return this.standalone.connect();
    if (this.checkStatus !== 'ready' || this.busyAction || this.dsRoom) return;
    this.busyAction = 'creating';
    this.alreadyInRoom = null;
    this.diagnostic = null;
    this.statusMessage = '正在创建海盗派对房间并分配 DS（最长约 30 秒，请勿重复提交）...';
    this.emitChange();

    const rt = getRuntimeSnapshot();
    const title = rt?.player_name ? `${rt.player_name}的海盗派对` : '加勒比海盗派对房';

    try {
      const result = await createRoom(GAME_MODE, title);
      if (this.disposed) return;
      const lobbyId = typeof result.room_id === 'string' ? result.room_id : '';
      this.activeLobbyRoomId = lobbyId;
      this.disconnectedRoomId = '';

      if (!result.connect) {
        this.statusMessage = '房间创建中（尚未返回连接票），请稍后在列表或重试进入';
        this.busyAction = '';
        this.emitChange();
        return;
      }

      await this.attachToDS(result, lobbyId);
    } catch (err) {
      if (this.disposed) return;
      this.handleRoomError(err as RoomRequestError, 'create');
    } finally {
      if (!this.disposed) {
        this.busyAction = '';
        this.emitChange();
      }
    }
  }

  public async joinExistingRoom(roomId: string): Promise<void> {
    if (this.standalone) {
      if (roomId.trim()) await this.standalone.connect(roomId.trim());
      return;
    }
    if (this.checkStatus !== 'ready' || this.busyAction || this.dsRoom || !roomId) return;
    this.busyAction = 'joining';
    this.alreadyInRoom = null;
    this.diagnostic = null;
    this.statusMessage = '正在加入房间并获取联机连接票...';
    this.emitChange();

    try {
      const result = await joinRoom(roomId);
      if (this.disposed) return;
      const lobbyId = typeof result.room_id === 'string' && result.room_id ? result.room_id : roomId;
      this.activeLobbyRoomId = lobbyId;
      this.disconnectedRoomId = '';

      if (!result.connect) {
        this.statusMessage = '房间正在准备中（暂未返回连接票），请稍后重试加入';
        this.busyAction = '';
        this.emitChange();
        return;
      }

      await this.attachToDS(result, lobbyId);
    } catch (err) {
      if (this.disposed) return;
      this.handleRoomError(err as RoomRequestError, 'join');
    } finally {
      if (!this.disposed) {
        this.busyAction = '';
        this.emitChange();
      }
    }
  }

  public async reconnectLastRoom(): Promise<void> {
    if (this.standalone) {
      await this.standalone.reconnect();
      return;
    }
    const targetId = this.disconnectedRoomId || this.activeLobbyRoomId;
    if (!targetId || this.busyAction || this.dsRoom) return;
    this.busyAction = 'reconnecting';
    this.statusMessage = '正在重新获取连接票并回到原房间...';
    this.emitChange();

    try {
      const result = await joinRoom(targetId);
      if (this.disposed) return;
      if (!result.connect) {
        this.statusMessage = '重连未取得连接票，请稍后重试';
        return;
      }
      await this.attachToDS(result, targetId);
    } catch (err) {
      if (this.disposed) return;
      const reqErr = err as RoomRequestError;
      if (reqErr.data?.result === 'NOT_FOUND' || reqErr.data?.result === 'ROOM_CLOSED') {
        this.disconnectedRoomId = '';
        this.activeLobbyRoomId = '';
        this.statusMessage = '原对局已结束或房间已回收，已返回大厅';
      } else {
        this.handleRoomError(reqErr, 'join');
      }
    } finally {
      if (!this.disposed) {
        this.busyAction = '';
        this.emitChange();
      }
    }
  }

  public async handleResumeOriginalRoom(): Promise<void> {
    if (this.standalone) return this.reconnectLastRoom();
    if (!this.alreadyInRoom) return;
    try {
      await resumeOriginalRoom({
        version_id: this.alreadyInRoom.versionId,
        room_id: this.alreadyInRoom.roomId,
      });
      this.statusMessage = '已通知平台切换至原房间所在固定版本...';
      this.emitChange();
    } catch (err) {
      this.statusMessage = err instanceof Error ? err.message : '无法恢复原房';
      this.onToast?.(this.statusMessage, 'danger');
      this.emitChange();
    }
  }

  public async leaveCurrentOrConflictRoom(explicitRoomId?: string): Promise<void> {
    if (this.standalone) return this.standalone.leave();
    const targetRoomId = explicitRoomId || this.alreadyInRoom?.roomId || this.activeLobbyRoomId || this.disconnectedRoomId;
    if (this.busyAction === 'leaving') return;
    this.busyAction = 'leaving';
    this.leavingVoluntarily = true;
    this.emitChange();

    if (this.dsRoom) {
      try {
        await this.dsRoom.leave();
      } catch {
        // DS 关闭失败时仍须调用平台 leaveRoom 释放座位
      }
      this.dsRoom = null;
      this.roomView = null;
      this.onRoomStateSync?.(null);
    }

    if (targetRoomId) {
      try {
        await leaveRoom(targetRoomId);
        this.activeLobbyRoomId = '';
        this.disconnectedRoomId = '';
        this.alreadyInRoom = null;
        this.statusMessage = '已安全退出房间并释放席位';
        this.onToast?.('已退出联机房间', 'info');
      } catch (err) {
        const reqErr = err as RoomRequestError;
        this.statusMessage = `退出房间失败：${reqErr.message || '请重试退出'}`;
        this.captureDiagnostic(reqErr, 'leave');
        this.onToast?.(this.statusMessage, 'danger');
      }
    }

    this.leavingVoluntarily = false;
    this.busyAction = '';
    this.emitChange();
    if (this.lobbyOpen && this.checkStatus === 'ready') {
      void this.refreshRoomList();
      this.startPolling();
    }
  }

  public sendLobby(type: string, payload: unknown = {}): void {
    if (this.standalone) this.standalone.send(type, payload);
    else this.dsRoom?.send(type, payload);
  }

  public sendToggleReady(): void {
    this.sendLobby('toggle_ready');
  }

  public sendStartMatch(): void {
    this.sendLobby('start_match');
  }

  public sendRollDice(): void {
    this.sendLobby('roll_dice');
  }

  public sendRaidOpponent(targetSessionId: string): void {
    this.sendLobby('raid_opponent', { targetSessionId });
  }

  public getDiagnosticCopyText(): string {
    if (!this.diagnostic) return '';
    return JSON.stringify(
      {
        action: this.diagnostic.action,
        status: this.diagnostic.status,
        result: this.diagnostic.result,
        request_id: this.diagnostic.requestId,
        version_id: this.diagnostic.versionId,
      },
      null,
      2,
    );
  }

  private async attachToDS(result: Awaited<ReturnType<typeof createRoom>>, lobbyRoomId: string): Promise<void> {
    this.stopPolling();
    const room = await connectDS<RawPartyState>(result);
    if (this.disposed) {
      void room.leave();
      return;
    }

    this.dsRoom = room;
    this.activeLobbyRoomId = lobbyRoomId;
    this.disconnectedRoomId = '';
    this.statusMessage = '已连接至海盗派对联机房';

    const $ = getStateCallbacks(room);
    const rebuild = () => this.rebuildRoomView();

    const stateProxy = $(room.state) as unknown as {
      players: {
        onAdd(cb: (player: RawPartyPlayer, key: string) => void): void;
        onRemove(cb: (player: RawPartyPlayer, key: string) => void): void;
      };
      listen(prop: keyof RawPartyState, cb: () => void): void;
    };

    stateProxy.players.onAdd((player: RawPartyPlayer) => {
      const playerProxy = $(player as unknown as object) as unknown as {
        listen(prop: keyof RawPartyPlayer, cb: () => void): void;
      };
      for(const key of ['slot','look','name','bot','difficulty'] as const) playerProxy.listen(key,rebuild);
      playerProxy.listen('ready', rebuild);
      playerProxy.listen('online', rebuild);
      playerProxy.listen('hp', rebuild);
      playerProxy.listen('keys', rebuild);
      playerProxy.listen('goblets', rebuild);
      playerProxy.listen('nodeId', rebuild);
      rebuild();
    });
    stateProxy.players.onRemove(() => rebuild());

    for(const key of ['rules','hostSessionId','chat','miniPhase','miniHits','miniKind','miniTarget','maxRounds','targetGoblets'] as const) stateProxy.listen(key,rebuild);
    stateProxy.listen('phase', rebuild);
    stateProxy.listen('round', rebuild);
    stateProxy.listen('turnSessionId', rebuild);
    stateProxy.listen('chestNodeId', rebuild);
    stateProxy.listen('lastEvent', rebuild);
    stateProxy.listen('winnerName', rebuild);
    stateProxy.listen('finished', rebuild);

    room.onMessage('evt', (evt: { summary?: string; type?: string }) => {
      if (evt?.summary) {
        this.onToast?.(evt.summary, evt.type === 'raid_hit' ? 'danger' : 'gold');
      }
      rebuild();
    });

    room.onMessage('finished', (msg: { winnerName?: string }) => {
      this.onToast?.(`👑 联机派对冠军：${msg?.winnerName || '海盗船长'}`, 'gold');
      rebuild();
    });

    room.onLeave((code) => {
      if (this.dsRoom === room) {
        this.dsRoom = null;
        this.roomView = null;
        this.onRoomStateSync?.(null);
      }
      if (!this.leavingVoluntarily && !this.disposed) {
        this.disconnectedRoomId = this.activeLobbyRoomId;
        this.statusMessage = `联机连接已断开（code ${code}），可点击「重连原房」或「退出占座」`;
        this.onToast?.('与联机房间断开连接', 'danger');
      }
      this.emitChange();
    });

    rebuild();
    this.onToast?.('成功进入海盗联机房间！', 'good');
  }

  private rebuildStandaloneView(snapshot: StandaloneSnapshot | null, roomId: string, sessionId: string): void {
    if (!snapshot) {
      this.roomView = null;
      this.onRoomStateSync?.(null);
      this.emitChange();
      return;
    }
    const rules = normalizeRules(snapshot.rules);
    const players: OnlinePlayerView[] = Object.entries(snapshot.players)
      .map(([sid, player]) => ({
        ...player, sessionId: sid, uid: sid, self: sid === sessionId, isSelf: sid === sessionId,
        difficulty: Math.max(0, Math.min(2, player.difficulty | 0)),
        look: normalizeLook(player.look, player.slot),
        nodeId: snapshot.board?.players[sid]?.nodeId ?? player.nodeId,
        keys: snapshot.board?.players[sid]?.keys ?? player.keys,
      })).sort((a, b) => a.slot - b.slot);
    this.roomView = {
      lobbyRoomId: roomId, dsSessionId: sessionId, phase: 'lobby', round: 0,
      maxRounds: rules.rounds, targetGoblets: rules.trophies,
      turnSessionId: '', chestNodeId: -1, lastEvent: '', winnerSessionId: '', winnerName: '',
      finished: false, players, isHost: snapshot.hostSessionId === sessionId, isMyTurn: false,
      rules, chat: snapshot.chat, miniPhase: '', miniHit: false, miniKind: '', miniTarget: -1,
      final: snapshot.final ?? null,
      board: snapshot.board ?? null,
      minigame: snapshot.minigame ?? null,
      preparation: snapshot.preparation ?? null,
      trialGeneration: snapshot.trialGeneration,
      notice: snapshot.notice,
    };
    this.onRoomStateSync?.(this.roomView);
    this.emitChange();
  }

  private rebuildRoomView(): void {
    if (!this.dsRoom) return;
    const st = this.dsRoom.state;
    const players: OnlinePlayerView[] = [];
    st.players.forEach((p, sid) => {
      if (p.slot < 0) return;
      players.push({
        bot:Boolean(p.bot), difficulty:Math.max(0,Math.min(2,p.difficulty|0)), look:normalizeLook(parseRoomJson(p.look),p.slot), self:sid===this.dsRoom?.sessionId,
        sessionId: sid,
        uid: p.uid,
        name: p.name,
        slot: p.slot,
        ready: p.ready,
        online: p.online,
        hp: p.hp,
        keys: p.keys,
        goblets: p.goblets,
        nodeId: p.nodeId,
        isSelf: sid === this.dsRoom?.sessionId,
      });
    });
    players.sort((a, b) => a.slot - b.slot);

    const selfSid = this.dsRoom.sessionId;
    const onlinePlayers = players.filter((p) => p.online);
    const isHost = st.hostSessionId ? st.hostSessionId === selfSid : onlinePlayers.filter(p=>!p.bot)[0]?.sessionId===selfSid;
    const chat = parseRoomJson(st.chat);
    const miniHits = parseRoomJson(st.miniHits);
    const phase = (st.phase === 'playing' || st.phase === 'finished' ? st.phase : 'lobby') as OnlineRoomView['phase'];

    this.roomView = {
      lobbyRoomId: this.activeLobbyRoomId,
      dsSessionId: selfSid,
      phase,
      round: st.round,
      maxRounds: st.maxRounds,
      targetGoblets: st.targetGoblets,
      turnSessionId: st.turnSessionId,
      chestNodeId: st.chestNodeId,
      lastEvent: st.lastEvent,
      winnerSessionId: st.winnerSessionId,
      winnerName: st.winnerName,
      finished: st.finished,
      players,
      isHost,
      rules: normalizeRules(parseRoomJson(st.rules)),
      chat: Array.isArray(chat) ? chat.filter((m):m is {name:string;text:string}=>typeof m?.name==='string'&&typeof m?.text==='string') : [],
      miniPhase: st.miniPhase || '',
      miniKind:st.miniKind||'',
      miniTarget:st.miniTarget??-1,
      miniHit: Array.isArray(miniHits) && miniHits.includes(selfSid),
      isMyTurn: phase === 'playing' && st.turnSessionId === selfSid,
    };

    this.onRoomStateSync?.(this.roomView);
    this.emitChange();
  }

  private handleRoomError(err: RoomRequestError, action: string): void {
    const code = err.data?.result;
    this.captureDiagnostic(err, action);

    if (code === 'ALREADY_IN_ROOM') {
      const origRoomId = typeof err.data?.room_id === 'string' ? err.data.room_id : '';
      const origVersionId = typeof err.data?.version_id === 'string' ? err.data.version_id : '';
      this.alreadyInRoom = {
        roomId: origRoomId,
        versionId: origVersionId,
        message: err.message || '当前账号仍占有一个未退出的联机房间',
      };
      this.statusMessage = '检测到你仍在旧房间中：可选择「恢复原房」或「先退出」后再建新房';
    } else if (code === 'DS_QUOTA_EXCEEDED') {
      this.statusMessage = '当前作品存活房间已达上限，请直接从下方房间列表加入已有房间';
    } else if (code === 'ROOM_FULL' || code === 'ROOM_CLOSED') {
      this.statusMessage = code === 'ROOM_FULL' ? '该房间已满员，请刷新选择其他房间' : '该房间已结束，请刷新列表';
      void this.refreshRoomList();
    } else if (code === 'DS_ALLOC_FAILED') {
      this.statusMessage = err.message || '房间服务器正在准备中，请稍后重试';
    } else {
      this.statusMessage = err.message || '房间操作失败，请稍后重试';
    }

    this.onToast?.(this.statusMessage, 'danger');
    this.emitChange();
  }

  private captureDiagnostic(err: RoomRequestError | undefined, fallbackAction: string): void {
    if (!err) return;
    this.diagnostic = {
      action: err.action || fallbackAction,
      status: err.status,
      result: err.data?.result,
      requestId: err.requestId,
      versionId: getRuntimeSnapshot()?.version_id,
      message: err.message || '请求异常',
    };
  }

  private startPolling(): void {
    if (this.pollTimer !== null || !this.lobbyOpen || this.checkStatus !== 'ready' || this.dsRoom) return;
    this.pollTimer = window.setInterval(() => {
      if (!this.lobbyOpen || this.dsRoom || this.checkStatus !== 'ready') {
        this.stopPolling();
        return;
      }
      void this.refreshRoomList();
    }, 5000);
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private emitChange(): void {
    this.onChange?.();
  }

  public dispose(): void {
    this.disposed = true;
    this.standalone?.dispose();
    this.stopPolling();
    this.unsubRuntime();
    this.unsubResumeFail();
    if (this.dsRoom) {
      void this.dsRoom.leave();
      this.dsRoom = null;
    }
  }
}
