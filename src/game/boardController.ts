import { createLobbyCharacter, type CharacterRig } from './lobbyCharacter';
import * as THREE from 'three';
import { podiumPlace } from './astralPodium';
import { withLoadDeadline } from '../domain/asset-load.mjs';
import {
  CHARACTER_COLOR_SWATCHES,
  inspectAndMountGlbPreview,
  isCharacterColorTintEnabled,
  setCharacterColorTintEnabled,
  type GlbInspectionReport,
  type GlbPreviewHandle,
} from './assetSlots';
import { BoardGraph } from './boardGraph';
import type { BoardTrialState } from '../domain/network-board.mjs';
import type { OnlineRoomView } from '../multiplayer/onlinePartySystem';
import { BOARD_CHARACTER_SCALE, boardWalkControls, findBoardSlot, planBoardWalk, tryBoardWalkCurve } from './boardSpacing';
import { BOARD_MAPS, sourceMaps, type BoardMapId } from './boardMaps';
import { GameSession } from './gameSession';
import { BoardDice } from './boardDice';
import { BoardEffects, preloadItems, type BoardEffectTask } from './boardEffects';
import { COLORS, normalizeLook, type OriginalCharacterId, type PartyLook } from '../domain/lobby-rules.mjs';
import { collectAt, useItem, preTurn, landExtension, roundExtensions, type ItemResult } from '../domain/board-items.mjs';
import { settleMatch } from '../domain/board-rewards.mjs';
import { createMinigameSettlement, type MinigameSettlement } from '../domain/minigame-rewards.mjs';
import { saveCheckpoint, type LobbyMatch, type MatchCheckpoint } from './lobbyState';
import {
  buildBoardScene,
  createDroppedKeyMesh,
  type BoardVisualHandles,
} from './realisticArt';
import {
  CHARACTER_ROSTER,
  GAME_CONFIG,
  ITEMS_CATALOG,
  MATCH_PRESETS,
  NORMAL_ITEM_POOL,
} from './config';
import type { MinigameHost } from '../minigames/host';
import { getLoadedMinigame, listMinigames, listPracticeGames, preloadMinigames } from '../minigames/registry';
import { supportsPlayers } from '../domain/minigame-manifest.mjs';
import type { MinigameManifest } from '../minigames/sdk';
import { DICE_JUMP_BLEND, type CharacterMotion } from './characterMotions';
import { sound } from './sound';
import type {
  ActivePrompt,
  AwardResult,
  BoardEdge,
  BoardTurnStep,
  DroppedKeyState,
  GamePhase,
  GameSnapshot,
  ItemId,
  MainMenuView,
  MatchPreset,
  MinigameStanding,
  PlayerState,
  ReaperClaim,
} from './types';

interface DroppedKeyVisual {
  state: DroppedKeyState;
  mesh: THREE.Group;
}

export interface BoardRouteChoice {
  label: string;
  position: THREE.Vector3;
  paid?: boolean;
  edge: BoardEdge | null;
}

export interface ToastEvent {
  text: string;
  tone: 'info' | 'good' | 'danger' | 'gold';
}

// Give the browser a paint opportunity before CPU-heavy scene work.
function afterNextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

const LOAD_STAGES = [
  '准备日落光照与天空…',
  '生成海岛、棋盘与材质…',
  '加载角色、道具与动画…',
  '渲染棋盘首帧…',
] as const;

const BOARD_WALK_SPEED = 5.8;
const BOARD_WALK_ACCELERATION = 11 * (BOARD_WALK_SPEED / 4.5) ** 2;
const BOARD_WALK_TURN_SPEED = THREE.MathUtils.degToRad(720);
const ONLINE_WALK_SECONDS = 0.25;
const ITEM_HOLD_SECONDS = .45;
const ONLINE_CANNON_SECONDS = 0.52;
const ONLINE_MAX_QUEUED_EDGES = 8;
// GameBoardController queues a one-second wait after HitDice before moving.

export class BoardController {
  public graph = new BoardGraph();
  private get activeMap(): BoardMapId { return this.graph.map; }
  private lobbyMatch: LobbyMatch | null = null;
  private checkpoint: MatchCheckpoint | null = null;
  private authoritativeBoard: BoardTrialState | null = null;
  private onlineDiceRoll: { playerId: number; value: number; elapsed: number; revealed: boolean } | null = null;
  private onlineFinal: import('../multiplayer/standaloneSession').MatchFinal | null = null;
  private onlineEffectKey = '';
  private shownLanding = -1;
  private shownPickup = 0;
  private onlineMotionScope = '';
  private onlineMotionSnapshot: { turn: string; completedTurns?: number; phase: BoardTrialState['phase']; diceValue: number; trace: number[]; nodes: Map<number, number> } | null = null;
  private readonly onlineWalks = new Map<number, {
    queue: { target: THREE.Vector3; cannon: boolean }[];
    motion: ReturnType<BoardController['makeBoardMotion']> | null;
    elapsed: number;
    duration: number;
    cannon: boolean;
  }>();

  private clearOnlineBoardMotion(): void {
    this.itemFocus = null;
    this.onlineMotionSnapshot = null;
    this.onlineWalks?.clear();
    this.onlineDiceRoll = null;
    this.boardDice?.clear();
  }

  public resyncOnlineBoardPresentation(reconnecting = false): void {
    if (!this.authoritativeBoard || this.phase !== 'board_turn') return;
    this.clearOnlineBoardMotion();
    this.syncAllPlayerPositionsImmediate();
    if (!reconnecting) this.projectOnlineBoardMotion(this.authoritativeBoard);
  }
  private localSession: GameSession | null = null;
  private notifiedBlockedSession: GameSession | null = null;

  private syncLocalSession(): void {
    const state = this.localSession!.state;
    for (const p of this.players) Object.assign(state.players[String(p.id)], {
      nodeId: p.nodeId, keys: p.keys, hp: p.hp, maxHp: p.maxHp, goblets: p.goblets, hasCactus: p.hasCactus,
      items: [...p.items], nukeTurns: p.nukeTurns, isSideSlot: p.isSideSlot, telemetry: { ...p.telemetry },
    });
    Object.assign(state, { usedItemThisTurn: this.usedItemThisTurn, bloodTideTurns: this.bloodTideTurns, wormTurns: this.wormTurns,
      weaponCacheNodeId: this.weaponCacheNodeId, weaponCacheRespawnTurns: this.weaponCacheRespawnTurns, cacheRespawnRounds: GAME_CONFIG.weaponCacheRespawnTurns });
    state.chestNodeId = this.chestNodeId;
    state.reaperClaims = Object.fromEntries([...this.reaperClaims].map(([node, claim]) => [node, { ...claim, ownerId: String(claim.ownerId) }]));
    state.droppedKeys = this.droppedKeys.map(({ state: d }) => ({ ownerId: String(d.ownerId), nodeId: d.nodeId, amount: d.amount }));
  }

  private projectLocalSession(): void {
    const state = this.localSession!.state;
    this.presentPickup(state.lastPickup);
    this.mineKeys = state.mineKeys ?? 0;
    for (const p of this.players) {
      const next = state.players[String(p.id)];
      Object.assign(p, next, { items: [...next.items] as ItemId[] });
      this.rigs.get(p.id)?.setCactusVisible(p.hasCactus);
      this.rigs.get(p.id)?.setNukeState(p.nukeTurns > 0);
    }
    this.usedItemThisTurn = state.usedItemThisTurn;
    this.bloodTideTurns = state.bloodTideTurns; this.wormTurns = state.wormTurns;
    this.weaponCacheNodeId = state.weaponCacheNodeId; this.weaponCacheRespawnTurns = state.weaponCacheRespawnTurns;
    this.placeWeaponCacheVisual();
    this.chestNodeId = state.chestNodeId;
    this.reaperClaims = new Map(Object.entries(state.reaperClaims).map(([node, claim]) => [Number(node), { ...claim, ownerId: Number(claim.ownerId) }]));
    this.remainingSteps = state.remainingSteps;
    this.lastDiceValue = state.diceValue;
    this.placeChestVisual();
    this.clearDroppedKeys();
    for (const d of state.droppedKeys) {
      const p = this.players[Number(d.ownerId)], nodeId = p.nodeId;
      p.nodeId = d.nodeId;
      this.spawnDroppedKeys(p, d.amount);
      p.nodeId = nodeId;
    }
    this.rebuildStandingPositions();
    this.syncAllPlayerPositionsImmediate();
  }

  private localCommand(type: string, payload: Record<string, unknown> = {}): void {
    if (!this.localSession) return;
    this.syncLocalSession();
    const result = this.localSession.command(type, payload);
    if (!result.ok) return;
    this.consumeLocalTurn();
  }

  private consumeLocalTurn(): void {
    const session = this.localSession!;
    const state = session.state;
    const events = state.events!.splice(0);
    if (state.phase === 'blocked') {
      this.activePrompt = null;
      this.routeChoices = [];
      this.turnStep = 'turn_end';
      this.boardLocomotion = 'idle';
      if (this.notifiedBlockedSession !== session) {
        this.notifiedBlockedSession = session;
        this.emitToast(`回合已停止：${state.notice}`, 'danger');
      }
      this.notify();
      return;
    }
    const move = events.find(e => e.type === 'moved');
    if (move?.edge) {
      this.routeChoices = [];
      this.activePrompt = null;
      this.stepAlongEdge(this.getActivePlayer(), move.edge);
      return;
    }
    for (const event of events) {
      if (event.type === 'damage' && event.result) {
        const player = this.players[Number(event.playerId)];
        this.hitFlashes.set(player.id, 1);
        const landing = events.find(e => e.type === 'landing' && e.kind === 6);
        const hazard = landing ? this.graph.getNode(landing.nodeId!).event : undefined;
        if (hazard !== 'ExplosiveTrap' && hazard !== 'CraneEvent') sound.hit();
      }
    }
    this.projectLocalSession();
    const landing = events.find(event => event.type === 'landing');
    if (landing && (landing.nodeId !== state.chestNodeId || landing.kind === 4)) {
      const player = this.getActivePlayer();
      const node = this.graph.getNode(landing.nodeId!);
      this.presentSpecialLanding(player,node.id,state.lastLanding?.reward,state.notice);
      if (node.type === 'key') {
        sound.keyPickup();
        this.emitToast(`${player.name} 踩中钥匙格，获得 ${node.amount} 把钥匙！`, 'good');
      } else if (node.type === 'heal') {
        sound.heal();
        this.emitToast(`${player.name} 踩中治疗格，生命恢复至 ${player.hp} HP`, 'good');
      } else if (node.type === 'skull') {
        const names: Record<string, string> = { BearTrap: '捕兽夹', SpearTrap: '长矛陷阱', ExplosiveTrap: '炸药陷阱', CraneEvent: '落吊货物' };
        const damage = events.find(event => event.type === 'damage' && event.playerId === state.turnSessionId);
        if (node.event === 'ExplosiveTrap' || node.event === 'CraneEvent') sound.explosion();
        this.emitToast(`${player.name} 触发${names[node.event ?? ''] ?? '陷阱'}，-${damage?.amount ?? 0} HP`, 'danger');
      }
    }
    if (this.players.some(p => p.goblets >= this.preset.targetGoblets)) { this.enterAwardsPhase(); return; }
    for (const [nodeId, claim] of Object.entries(state.reaperClaims)) this.visuals.setReaperTileColor(Number(nodeId), this.players[Number(claim.ownerId)].colorHex);
    if (events.some(e => e.type === 'turn_finished')) {
      this.totalTurnsTaken = state.completedTurns;
      if (state.phase === 'round_pending') {
        if (listMinigames(this.players.length).length) this.enterMinigameIntro();
        else this.continueBoardRound();
        return;
      }
      this.turnIndex = state.order.indexOf(state.turnSessionId);
      this.beginPlayerTurn();
      return;
    }
    if (state.phase === 'extension_pending') { this.resolveLandingTile(this.getActivePlayer()); return; }
    if (state.phase === 'branch_choice' || state.phase === 'cannon_choice') {
      const p = this.getActivePlayer();
      const current = this.graph.getNode(p.nodeId);
      const choices: BoardRouteChoice[] = state.phase === 'branch_choice'
        ? state.branchOptions.map((edge, index) => ({ label: `路线 ${index + 1}`, edge, position: this.nodePosition(edge.to) }))
        : [
          { label: state.remainingSteps > 0 ? '继续步行' : '留在此格', edge: null, position: this.nodePosition(current.id).lerp(this.nodePosition(current.edges.find(e => e.moveType === 'walk')!.to), 0.72) },
          { label: `大炮 · ${state.window?.keyCosts?.fire} 钥匙`, edge: current.edges.find(e => e.moveType === 'cannon')!, position: this.nodePosition(current.id).lerp(this.nodePosition(current.edges.find(e => e.moveType === 'cannon')!.to), 0.16), paid: true },
        ];
      if (p.isHuman) this.showRouteChoices(choices);
      else {
        const best = state.phase === 'cannon_choice'
          ? (this.graph.shortestDistance(choices[1].edge!.to, this.chestNodeId) + 3 < this.graph.shortestDistance(p.nodeId, this.chestNodeId) ? 1 : 0)
          : choices.reduce((best, choice, i) => {
            const score = (edge: BoardEdge) => this.graph.shortestDistance(edge.to, this.chestNodeId, p.keys - (edge.keyCost ?? 0))
              + (this.bloodTideTurns > 0 && this.graph.getNode(edge.to).isWaterZone && p.hp <= 15 ? 4 : 0)
              + (edge.keyCost && p.keys - edge.keyCost < GAME_CONFIG.chestKeyCost ? 5 : 0);
            return score(choice.edge!) < score(choices[best].edge!) ? i : best;
          }, 0);
        this.routeChoices = choices; this.turnStep = 'branch_choice'; this.chooseBoardRoute(best);
      }
    } else if (state.phase === 'chest_choice' || state.phase === 'reaper_choice') {
      const chest = state.phase === 'chest_choice', p = this.getActivePlayer();
      this.turnStep = chest ? 'chest_choice' : 'reaper_choice';
      this.humanAutoTimer = this.lobbyMatch?.rules.turnSeconds ?? (this.preset.id === 'quick' ? 1.1 : 0);
      this.activePrompt = {
        kind: chest ? 'chest' : 'reaper', title: chest ? '发现宝藏箱！' : '死神领地契约',
        subtitle: chest ? `消耗 ${state.chestKeyCost} 把钥匙兑换 1 座圣杯` : '选择对手踩中时的掠夺方式。',
        options: chest ? [{ id: 'buy', label: `立即开箱 (-${state.chestKeyCost} 钥匙)` }, { id: 'skip', label: '先路过保留钥匙' }]
          : [{ id: 'keys', label: '吸取 10 把钥匙' }, { id: 'hp', label: '吸取 8 点生命' }],
      };
      if (!p.isHuman) this.resolvePromptChoice(chest ? 'buy' : p.hp < 18 ? 'hp' : 'keys');
    } else if (state.phase === 'landing_pending') {
      this.turnStep = 'resolving_tile';
      this.activePrompt = null;
      this.boardLocomotion = 'idle';
      this.effects.spawnRingBurst(this.getSlotWorldPos(this.getActivePlayer()), 0xffd24d);
    } else if (state.phase === 'moving') { this.turnStep = 'moving'; this.activePrompt = null; }
    this.notify();
  }
  private preparingGeneration = 0;
  private preparedGeneration = 0;
  private preparationReadySent = false;
  private boardSessions: string[] = [];
  private selfSessionId = '';
  private onlineMinigame: import('../domain/network-minigame.mjs').NetworkMinigame | null = null;
  private onlineMinigameGeneration = '';
  private onlineMinigameReady = '';
  private trialRoomId = '';
  private leavingTrialRoomId = '';
  private matchRequest = 0;
  public commandSink: ((type: string, payload: unknown) => void) | null = null;
  public onLeaveBoardTrial: (() => void) | null = null;

  private cancelLocalPreparation(): void {
    // 服务器已取消或切换代次：只撤销本地任务，不发cancel、不离开房间。
    this.preparingGeneration = 0;
    this.preparedGeneration = 0;
    this.preparationReadySent = false;
    this.authoritativeBoard = null;
    this.returnToMainMenu();
    this.setMenuView('multiplayer');
  }

  public applyOnlineRoom(room: OnlineRoomView | null): void {
    if (this.disposed) return;
    const scope = room ? `${room.lobbyRoomId}:${room.trialGeneration ?? room.preparation?.generation ?? ''}:${room.board?.map ?? room.preparation?.board.map ?? ''}:${room.minigame?.generation ?? ''}:${Boolean(room.final)}` : '';
    if (scope !== this.onlineMotionScope) {
      this.clearOnlineBoardMotion();
      this.onlineMotionScope = scope;
    }
    this.onlineFinal = room?.final ?? null;
    if (room?.final && room.board?.roster) room = { ...room, players: Object.values(room.board.roster).map(p => ({ ...p, self: p.sessionId === room!.dsSessionId, isSelf: p.sessionId === room!.dsSessionId })).sort((a,b) => a.slot-b.slot) };
    const preparation = room?.preparation;
    if (preparation && this.preparingGeneration !== preparation.generation) {
      if (this.preparingGeneration) this.cancelLocalPreparation();
      this.preparingGeneration = preparation.generation;
      this.preparationReadySent = false;
    }
    if (!preparation && this.preparingGeneration) {
      const accepted = room?.board && room?.trialGeneration === this.preparingGeneration;
      this.preparingGeneration = 0;
      if (accepted && this.boardPrepared && this.preparedGeneration === room?.trialGeneration) {
        this.authoritativeBoard = room.board!;
        this.enterMatch();
        this.notify();
        return;
      }
      this.cancelLocalPreparation();
    }
    const board = room?.board ?? preparation?.board ?? null;
    if (!board || !room) {
      this.leavingTrialRoomId = '';
      if (this.authoritativeBoard) {
        this.authoritativeBoard = null;
        this.returnToMainMenu();
      }
      return;
    }
    if (this.leavingTrialRoomId === room.lobbyRoomId) return;
    if (this.authoritativeBoard && (this.authoritativeBoard.map !== board.map || this.boardSessions.join() !== room.players.filter(p => p.slot >= 0).sort((a,b) => a.slot-b.slot).map(p => p.sessionId).join())) {
      this.authoritativeBoard = null;
      this.returnToMainMenu();
    }
    const starting = !this.authoritativeBoard;
    this.authoritativeBoard = board;
    if (starting) {
      this.onlineEffectKey = '';
      this.shownLanding = -1;
      if (this.phase !== 'title') {
        this.authoritativeBoard = null;
        this.returnToMainMenu();
        this.authoritativeBoard = board;
      }
      this.selfSessionId = room.dsSessionId;
      this.trialRoomId = room.lobbyRoomId;
      const seats = room.players.filter(p => p.slot >= 0).slice().sort((a,b) => a.slot-b.slot);
      this.boardSessions = seats.map(p => p.sessionId);
      this.launchLocalLobby({ rules: {...room.rules, mode: 'board', map: board.map as BoardMapId}, seats });
    } else if (this.boardPrepared && this.phase !== 'loading') {
      if (this.onlineFinal) {
        if (this.phase !== 'podium') {
          this.clearOnlineBoardMotion();
          this.enterAwardsPhase();
        }
        else this.notify();
        return;
      }
      this.onlineMinigame = room.minigame ?? null;
      if (this.onlineMinigame) this.projectOnlineMinigame();
      else {
        if (this.onlineMinigameGeneration) {
          this.onlineMinigameGeneration = ''; this.minigame.stopAndHide();
          this.visuals.boardGroup.visible = true; this.phase = 'board_turn';
        }
        this.projectOnlineBoard();
      }
    }
  }

  private projectOnlineMinigame(): void {
    const mini = this.onlineMinigame;
    if (!mini) return;
    if (this.onlineMinigameGeneration !== mini.generation) {
      this.clearOnlineBoardMotion();
      if (this.onlineMinigameGeneration) this.minigame.stopAndHide();
      this.onlineMinigameGeneration = mini.generation;
      const generation = mini.generation;
      const request = this.matchRequest;
      let failed = false;
      const current = () => !failed && !this.disposed && request === this.matchRequest
        && this.onlineMinigame?.generation === generation && this.authoritativeBoard !== null;
      const onError = (error: unknown) => {
        if (!current()) return;
        failed = true;
        this.onlineMinigameReady = '';
        if (this.onlineMinigame?.phase === 'loading') this.commandSink?.('minigame_load_failed', { generation });
        else {
          console.error('[minigames] 联机表现失败', error);
          this.emitToast('小游戏显示异常，等待服务端结果', 'danger');
        }
      };
      this.onlineMinigameReady = '';
      this.startWhenReady = false;
      this.minigameStandings = [];
      this.visuals.boardGroup.visible = false;
      this.phase = 'minigame_intro';
      void preloadMinigames([mini.simulation.id]).then(async () => {
        if (!current()) return;
        this.minigame.start(mini.simulation.id, this.players, () => {}, {
          seed: mini.seed, durationSec: mini.simulation.durationSec,
          authority: () => this.onlineMinigame?.generation === generation ? this.onlineMinigame.simulation : mini.simulation,
          networkPhase: () => this.onlineMinigame?.phase ?? 'loading',
          onError,
          sendInput: intent => {
            const snapshot = this.onlineMinigame;
            if (current() && snapshot?.phase === 'playing') this.commandSink?.('minigame_input', { generation, tick: snapshot.simulation.tick, intent });
          },
        });
        await this.minigame.ready();
        if (!current()) return;
        this.onlineMinigameReady = generation;
        if (this.startWhenReady) this.beginMinigamePlay();
        this.notify();
      }).catch(onError);
    }
    this.phase = mini.phase === 'playing' ? 'minigame_play' : mini.phase === 'result' ? 'minigame_result' : 'minigame_intro';
    if (mini.phase === 'result') this.minigameStandings = mini.rewards.map(s => ({ ...s, itemAwarded: s.itemAwarded as ItemId | null }));
    this.minigame.update(0, this.totalTime);
    this.notify();
  }

  private projectOnlineBoard(): void {
    if (this.onlineFinal) { if (this.phase !== 'podium') this.enterAwardsPhase(); return; }
    const board = this.authoritativeBoard;
    if (!board) return;
    this.turnOrder = board.order.map(sid => this.boardSessions.indexOf(sid)).filter(id => id >= 0);
    this.turnIndex = Math.max(0, board.order.indexOf(board.turnSessionId));
    for (const player of this.players) {
      const state = board.players[this.boardSessions[player.id]];
      if (state) {
        player.nodeId = state.nodeId; player.keys = state.keys;
        player.hp = state.hp ?? player.hp; player.goblets = state.goblets ?? player.goblets;
        player.items = [...(state.items ?? [])] as ItemId[];
        player.hasCactus = state.hasCactus ?? false; player.nukeTurns = state.nukeTurns ?? 0;
        this.rigs.get(player.id)?.setCactusVisible(player.hasCactus);
        this.rigs.get(player.id)?.setNukeState(player.nukeTurns > 0);
      }
    }
    if (board.chestNodeId !== undefined) { this.chestNodeId = board.chestNodeId; this.placeChestVisual(); }
    this.bloodTideTurns = board.bloodTideTurns ?? 0; this.wormTurns = board.wormTurns ?? 0;
    this.weaponCacheNodeId = board.weaponCacheNodeId ?? -1;
    this.weaponCacheRespawnTurns = board.weaponCacheRespawnTurns ?? 0;
    this.mineKeys = board.mineKeys ?? 0;
    this.placeWeaponCacheVisual();
    this.clearDroppedKeys();
    for (const drop of board.droppedKeys ?? []) {
      const victim = this.players[this.boardSessions.indexOf(drop.ownerId)], savedNode = victim.nodeId;
      victim.nodeId = drop.nodeId; this.spawnDroppedKeys(victim, drop.amount); victim.nodeId = savedNode;
    }
    this.round = board.round ?? this.round;
    this.lastDiceValue = board.diceValue;
    this.remainingSteps = board.remainingSteps;
    this.turnStep = board.phase === 'await_roll' ? 'action_choice' : board.phase === 'branch_choice' ? 'branch_choice' : board.phase === 'moving' ? 'moving' : 'turn_end';
    this.routeChoices = board.phase === 'branch_choice' && board.turnSessionId === this.selfSessionId
      ? board.branchOptions.map(option => ({ label: `${option.moveType === 'cannon' ? '炮台' : '路线'} → ${option.to}${option.keyCost ? ` · ${option.keyCost} 钥匙` : ''}`, position: this.nodePosition(option.to), paid: option.keyCost > 0, edge: null })) : [];
    this.activeTask = null;
    this.activePrompt = null;
    this.rebuildStandingPositions();
    this.presentPickup(board.lastPickup);
    const preview = board.phase === 'await_roll' ? board.itemPreview : null;
    this.itemSelection = preview ? {
      itemId: preview.itemId as ItemId,
      targetId: preview.targetId === null ? null : this.boardSessions.indexOf(preview.targetId),
    } : null;
    if (this.itemSelection) this.turnStep = 'item_targeting';
    this.projectOnlineBoardMotion(board);
    this.visuals.updatePathGuide(board.trace);
    const item = board.lastItem;
    const effectKey = item ? `${this.trialRoomId}:${item.playerId}:${item.serial}` : '';
    if (item && effectKey !== this.onlineEffectKey) {
      this.onlineEffectKey = effectKey;
      const user = this.players[this.boardSessions.indexOf(item.playerId)];
      if (user && Object.hasOwn(ITEMS_CATALOG,item.item)) {
        const id = item.item as ItemId;
        const target = this.players[this.boardSessions.indexOf(item.targetId ?? '')] ?? user;
        const impact = this.nodePosition(item.to ?? target.nodeId);
        const duration = this.effects.use(id, this.nodePosition(item.from ?? user.nodeId), impact,
          (item.route ?? []).map(n => this.nodePosition(n)));
        if (item.targetId) this.focusItem(impact,duration);
        this.emitToast(`${user.name} 使用了${ITEMS_CATALOG[id].name}`, 'gold');
      }
    }
    const landing = board.lastLanding;
    if (board.phase === 'landing_pending' && landing && board.revision !== this.shownLanding) {
      this.shownLanding = board.revision;
      const player = this.players[this.boardSessions.indexOf(landing.playerId)];
      if (player && landing.origin !== undefined) this.presentSpecialLanding(player,landing.origin,landing.reward,landing.notice);
    }
    this.notify();
  }

  private presentPickup(pickup: BoardTrialState['lastPickup']) {
    if (!pickup || pickup.serial === this.shownPickup) return;
    this.shownPickup = pickup.serial;
    const id = this.authoritativeBoard ? this.boardSessions.indexOf(pickup.playerId) : Number(pickup.playerId);
    if (!this.players[id]) return;
    sound.keyPickup();
    this.emitToast(`${this.players[id].name} 拾取了 ${pickup.amount} 把钥匙`, 'gold');
  }

  private presentSpecialLanding(player: PlayerState, origin: number, reward?: string, notice?: string) {
    const type = this.graph.getNode(origin).type;
    const pos = this.getSlotWorldPos(player);
    if (['warp','ice','exit'].includes(type)) {
      this.effects.warp(this.nodePosition(origin),pos);
      sound.portal();
      this.emitToast(`${player.name} · ${notice || '星门传送'}`, 'gold');
      this.updateCamera(0,true);
    } else if (notice && ['home','fortune','prize'].includes(type)) {
      if (type === 'fortune') sound.keyPickup();
      this.emitToast(`${player.name} · ${notice}`, type === 'home' || notice.includes('死亡') ? 'danger' : 'gold');
      if (notice.includes('死亡')) this.updateCamera(0,true);
    } else if (type === 'spring') {
      this.effects.spawnRingBurst(pos,0x37efbe);
      sound.heal();
      this.emitToast(`${player.name} 获得双重补给：生命恢复至 ${player.hp}，钥匙 +5`, 'good');
    } else if (type === 'item' && reward && Object.hasOwn(ITEMS_CATALOG,reward)) {
      this.effects.pickup(reward as ItemId,pos);
      sound.keyPickup();
      this.emitToast(`${player.name} 领取了${ITEMS_CATALOG[reward as ItemId].name}`, 'good');
    }
  }
  private projectOnlineBoardMotion(board: BoardTrialState): void {
    const previous = this.onlineMotionSnapshot;
    const trace = board.trace;
    const sameTurn = previous?.turn === board.turnSessionId && previous.completedTurns === board.completedTurns;
    const extendsTrace = sameTurn && previous.trace.length <= trace.length
      && previous.trace.every((node, index) => node === trace[index]);
    if (extendsTrace && previous.phase === 'await_roll' && !previous.diceValue && board.diceValue > 0) {
      const playerId = this.boardSessions.indexOf(board.turnSessionId);
      if (playerId >= 0) this.onlineDiceRoll = { playerId, value: board.diceValue, elapsed: 0, revealed: false };
    }
    for (const player of this.players) {
      const rig = this.rigs.get(player.id);
      if (!rig) continue;
      const target = this.getSlotWorldPos(player).clone();
      const oldNode = previous?.nodes.get(player.id);
      const active = this.boardSessions[player.id] === board.turnSessionId;
      const added = extendsTrace && active ? trace.slice(previous.trace.length) : [];
      const route = oldNode === undefined ? [] : [oldNode, ...added];
      const edges = route.slice(1).map((to, index) => this.graph.getNode(route[index]).edges.find(edge => edge.to === to));
      const validRoute = added.length > 0 && trace[previous!.trace.length - 1] === oldNode
        && added.at(-1) === player.nodeId && edges.length === added.length && edges.every(Boolean);
      const walk = this.onlineWalks.get(player.id);
      // 轮转后的旧玩家可完成最后一步；同回合 trace 回退或改写则撤销旧路径。
      const resetTrace = sameTurn && !extendsTrace && active;
      if (validRoute && !resetTrace) {
        const next = walk ?? { queue: [], motion: null, elapsed: 0, duration: 0, cannon: false };
        const targets = added.map((node, index) => ({
          target: index === added.length - 1 ? target : findBoardSlot(this.nodePosition(node), this.otherStandingPositions(player)).clone(),
          cannon: edges[index]?.moveType === 'cannon',
        }));
        if (next.queue.length + targets.length <= ONLINE_MAX_QUEUED_EDGES) {
          next.queue.push(...targets);
          this.onlineWalks.set(player.id, next);
        } else {
          this.onlineWalks.delete(player.id);
          rig.root.position.copy(target);
        }
      } else if (oldNode !== player.nodeId || !previous || resetTrace || added.length > 0) {
        this.onlineWalks.delete(player.id);
        rig.root.position.copy(target);
        if (this.onlineDiceRoll?.playerId === player.id) this.onlineDiceRoll = null;
      } else if (!walk) {
        rig.root.position.copy(target);
      }
      this.highlightPlayer(player.id, rig);
    }
    // 不保存网络对象引用：调用方可能原地更新快照。
    this.onlineMotionSnapshot = { turn: board.turnSessionId, completedTurns: board.completedTurns, phase: board.phase,
      diceValue: board.diceValue, trace: [...trace], nodes: new Map(this.players.map(p => [p.id, p.nodeId])) };
  }

  private updateOnlineBoardMotion(dt: number): void {
    const roll = this.onlineDiceRoll;
    const rollRig = roll ? this.rigs.get(roll.playerId) : undefined;
    const exitTime = Math.max(.68, rollRig?.diceJumpExitTime ?? 0);
    if (roll) {
      if (!roll.elapsed) sound.boardDiceJump();
      roll.elapsed += dt;
    }
    const diceAnchor = roll
      ? (!roll.revealed ? rollRig?.root.position : undefined)
      : this.turnStep === 'action_choice' ? this.rigs.get(this.getActivePlayer()?.id)?.root.position : undefined;
    this.updateBoardDice(dt, diceAnchor);
    for (const player of this.players) {
      const rig = this.rigs.get(player.id);
      if (!rig) continue;
      const walk = this.onlineWalks.get(player.id);
      const before = rig.root.position.clone();
      let moving = false;
      let flying = false;
      const rolling = roll?.playerId === player.id;
      if (walk && !rolling) {
        if (!walk.motion && walk.queue.length) {
          const { target, cannon } = walk.queue.shift()!;
          const origin = rig.root.position.clone();
          walk.motion = this.makeBoardMotion(rig.root, cannon ? [origin, target] : planBoardWalk(origin, target, this.otherStandingPositions(player)));
          walk.cannon = cannon;
          walk.duration = cannon ? ONLINE_CANNON_SECONDS : ONLINE_WALK_SECONDS / this.walkRate;
          walk.elapsed = 0;
          if (cannon) sound.cannonFire();
        }
        if (walk.motion) {
          moving = true;
          flying = walk.cannon;
          walk.elapsed += dt * (!flying && walk.queue.length >= 2 ? 1.5 : 1);
          const t = Math.min(1, walk.elapsed / walk.duration);
          walk.motion.sample(t, flying ? Math.sin(t * Math.PI) * 7 : 0, dt);
          if (t === 1) {
            walk.motion = null;
            if (!walk.queue.length) {
              this.onlineWalks.delete(player.id);
              rig.root.position.copy(this.getSlotWorldPos(player));
            }
          }
        }
      }
      const speed = dt > 0 ? Math.hypot(rig.root.position.x - before.x, rig.root.position.z - before.z) / dt : 0;
      const motion: CharacterMotion = rolling && roll.elapsed < exitTime ? 'diceJump' : flying ? 'fall' : moving ? 'walk' : 'idle';
      const cue = rig.updateMotion(this.totalTime + player.id * 0.9, motion, 0, speed / BOARD_WALK_SPEED);
      if (rolling && !roll.revealed && (cue === 'diceImpact' || roll.elapsed >= exitTime)) {
        roll.revealed = true;
        this.boardDice?.reveal(roll.value, this.camera);
        sound.boardDicePop();
        this.emitToast(`${player.name} 掷出了 ${roll.value} 点！`, 'info');
      }
    }
    if (roll && roll.elapsed >= exitTime + DICE_JUMP_BLEND.exit) this.onlineDiceRoll = null;
  }

  private readonly aiDifficulty = new Map<number, number>();
  private boardVisuals: BoardVisualHandles | null = null;
  private minigameEngine: MinigameHost | null = null;
  private boardDice: BoardDice | null = null;
  private readonly crowdDiceAnchor = new THREE.Vector3();

  private updateBoardDice(dt: number, anchor?: THREE.Vector3): void {
    if (anchor) {
      const active = this.getActivePlayer();
      if (this.players.some(p => p.id !== active.id && p.nodeId === active.nodeId)) {
        // Keep the die beside the formation, not over the face of the rear player.
        const offset = Math.min(3.65, this.camera.aspect * 3.1);
        anchor = this.crowdDiceAnchor.setFromMatrixColumn(this.camera.matrixWorld, 0)
          .multiplyScalar(offset).add(anchor);
        anchor.y -= 1.1;
      }
    }
    this.boardDice?.update(dt, this.camera, anchor);
  }
  private get visuals(): BoardVisualHandles { return this.boardVisuals!; }
  public get minigame(): MinigameHost { return this.minigameEngine!; }

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private parallelCamera?: THREE.OrthographicCamera;
  private readonly rigs = new Map<number, CharacterRig>();
  private readonly hitFlashes = new Map<number, number>();
  private readonly standingPositions = new Map<number, THREE.Vector3>();
  private boardLocomotion: 'idle' | 'walk' | 'jump' = 'idle';
  private boardWalkSpeed = 0;
  private get walkRate(): number { return this.lobbyMatch?.rules.fastWalk ? 1.5 : 1; }
  private walkCarry = 0;
  private boardWalkEntry: { to: number; control: THREE.Vector3 } | null = null;

  private phase: GamePhase = 'title';
  private loadStage = 0;
  private loadAbort: AbortController | null = null;
  private loadError = '';
  private loadBytes = 0;
  private loadTotal = 0;
  private boardPrepared = false;
  private rigsDirty = true;
  private disposed = false;
  private previewRequest = 0;
  private menuView: MainMenuView = 'home';

  private readonly previewAnchor = new THREE.Group();
  private previewPedestal: THREE.Group | null = null;
  private previewHandle: GlbPreviewHandle | null = null;
  private previewRotationDeg = 0;
  private previewTintColor: number | null = CHARACTER_COLOR_SWATCHES[0].colorNum;
  private previewError = '';
  private previewLoading = false;
  private readonly customPlayerColors = new Map<number, { colorHex: string; colorNum: number }>();

  private turnStep: BoardTurnStep = 'action_choice';
  private preset: MatchPreset = MATCH_PRESETS[0]; // default quick 1-round blitz; player can switch to 5/10 rounds anytime
  private round = 1;
  private turnOrder: number[] = [0, 1, 2, 3];
  private turnIndex = 0;
  private humanAutoTimer = 0;

  private players: PlayerState[] = [];
  private chestNodeId = -1;
  private weaponCacheNodeId = -1;
  private weaponCacheRespawnTurns = 0;
  private mineKeys = 0;
  private bloodTideTurns = 0;
  private wormTurns = 0;
  private reaperClaims = new Map<number, ReaperClaim>();
  private droppedKeys: DroppedKeyVisual[] = [];
  private nextDropKeyId = 1;

  private lastDiceValue = 0;
  private diceRoll: { elapsed: number; value: number; revealed: boolean } | null = null;
  private remainingSteps = 0;
  private usedItemThisTurn = false;
  private itemSelection: GameSnapshot['itemSelection'] = null;
  private itemFocus: { position: THREE.Vector3; until: number } | null = null;

  private focusItem(position: THREE.Vector3, duration: number) {
    this.itemFocus = {position, until:this.totalTime + duration + ITEM_HOLD_SECONDS};
    this.updateCamera(0,true);
  }
  private activePrompt: ActivePrompt | null = null;
  private routeChoices: BoardRouteChoice[] = [];

  private minigameStandings: MinigameStanding[] = [];
  private practice: { game: MinigameManifest; players: PlayerState[]; standings: MinigameStanding[] } | null = null;
  private nextMinigameIdx = 0;
  private localMinigameGeneration = 0;
  private startWhenReady = false;
  private awards: AwardResult[] = [];
  private winnerId: number | null = null;
  private totalTurnsTaken = 0;
  private minigamesCompleted = 0;

  private overviewCamera = false;
  private cameraYawOffset = 0;
  private overviewZoom = 1;
  private readonly overviewCenter = new THREE.Vector3();
  private readonly cameraLook = new THREE.Vector3();
  private readonly camTargetPos = new THREE.Vector3(0, 16, 18);
  private readonly camTargetLook = new THREE.Vector3(0, 0.5, 0);

  // Async action choreography timers driven purely by real delta time (no runaway setTimeout leaks)
  private activeTask: BoardEffectTask | null = null;
  private stepDelayTimer = 0;
  private readonly effects = new BoardEffects(() => this.visuals.fxGroup);
  private totalTime = 0;

  // Event callbacks for UI
  public onStateChange: (() => void) | null = null;
  public onToast: ((ev: ToastEvent) => void) | null = null;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    private readonly prepareEnvironment: () => void,
    private readonly renderPreparedBoard: () => void,
  ) {
    this.scene = scene;
    this.camera = camera;
    this.resetRoster();
  }

  public hasWorldView(): boolean {
    if (this.phase === 'title') return this.menuView === 'model_lab';
    return this.phase !== 'loading';
  }

  public getRenderBoardMap(): BoardMapId | null {
    // The loading pipeline also renders one warm-up frame of the board.
    return this.phase === 'board_turn' || this.phase === 'loading' || this.phase === 'podium' ? this.activeMap : null;
  }

  public getRenderCamera(): THREE.Camera {
    return this.phase.startsWith('minigame_') && this.parallelCamera ? this.parallelCamera : this.camera;
  }

  private initModelPreviewStage(): void {
    // Standalone model lab; it does not need to build the game board.
    this.previewAnchor.position.set(-5.2, 0.48, 8.1);
    this.previewAnchor.visible = false;

    const pedestal = new THREE.Group();
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.08, 0.14, 32),
      new THREE.MeshStandardMaterial({ color: 0x3b3128, roughness: 0.78, metalness: 0.12 }),
    );
    base.position.y = -0.07;
    base.receiveShadow = true;

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.86, 0.96, 32),
      new THREE.MeshBasicMaterial({ color: 0xe6be72, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;

    // 朝向指示箭头（指示游戏内 +Z 正面）
    const arrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.16, 0.42, 4),
      new THREE.MeshStandardMaterial({ color: 0xf0c259, emissive: 0x6b4510, roughness: 0.4 }),
    );
    arrow.rotation.x = Math.PI / 2;
    arrow.position.set(0, 0.06, 1.05);

    pedestal.add(base, ring, arrow);
    this.previewAnchor.add(pedestal);
    this.previewPedestal = pedestal;
    this.scene.add(this.previewAnchor);
  }

  public setMenuView(view: MainMenuView): void {
    if (this.phase !== 'title') return;
    if (view === 'model_lab' && !this.previewPedestal) {
      this.prepareEnvironment();
      this.initModelPreviewStage();
    }
    this.menuView = view;
    this.previewAnchor.visible = view === 'model_lab';
    if (view === 'model_lab') this.updateCamera(0, true);
    sound.click();
    this.notify();
    if (view === 'model_lab' && !this.previewHandle && !this.previewLoading) {
      void this.loadPreviewModel('caramel');
    }
  }

  public getMenuView(): MainMenuView {
    return this.menuView;
  }

  public getPreviewState(): {
    loading: boolean;
    error: string;
    rotationDeg: number;
    tintColor: number | null;
    colorTintEnabled: boolean;
    activeClipIndex: number;
    report: GlbInspectionReport | null;
  } {
    return {
      loading: this.previewLoading,
      error: this.previewError,
      rotationDeg: this.previewRotationDeg,
      tintColor: this.previewTintColor,
      colorTintEnabled: isCharacterColorTintEnabled(),
      activeClipIndex: this.previewHandle?.getActiveClipIndex() ?? 0,
      report: this.previewHandle?.report ?? null,
    };
  }

  public setColorTintEnabled(enabled: boolean): void {
    setCharacterColorTintEnabled(enabled);
    for (const p of this.players) {
      this.rigs.get(p.id)?.setCharacterColor(p.colorNum, enabled);
    }
    this.previewTintColor = enabled ? (this.players[0]?.colorNum ?? CHARACTER_COLOR_SWATCHES[0].colorNum) : null;
    this.previewHandle?.setTintColor(this.previewTintColor);
    sound.click();
    this.emitToast(
      enabled ? '已开启骨骼模型阵营着色（4 名角色独立配色）' : '已切换为骨骼模型原色素体（无染色）',
      'info',
    );
    this.notify();
  }

  public setPlayerColor(playerId: number, colorHex: string, colorNum: number): void {
    this.customPlayerColors.set(playerId, { colorHex, colorNum });
    const player = this.players.find((p) => p.id === playerId);
    if (player) {
      player.colorHex = colorHex;
      player.colorNum = colorNum;
      if (!isCharacterColorTintEnabled()) {
        setCharacterColorTintEnabled(true);
        for (const p of this.players) {
          this.rigs.get(p.id)?.setCharacterColor(p.colorNum, true);
        }
      } else {
        this.rigs.get(player.id)?.setCharacterColor(colorNum, true);
      }
      if (playerId === 0) {
        this.previewTintColor = colorNum;
        this.previewHandle?.setTintColor(colorNum);
      }
    }
    sound.click();
    this.notify();
  }

  public resetAllPlayerColors(): void {
    this.customPlayerColors.clear();
    setCharacterColorTintEnabled(true);
    for (const entry of CHARACTER_ROSTER) {
      const p = this.players.find((x) => x.id === entry.id);
      if (p) {
        p.colorHex = entry.colorHex;
        p.colorNum = entry.colorNum;
        this.rigs.get(p.id)?.setCharacterColor(p.colorNum, true);
      }
    }
    this.previewTintColor = CHARACTER_ROSTER[0].colorNum;
    this.previewHandle?.setTintColor(this.previewTintColor);
    sound.click();
    this.emitToast('已恢复默认四色海盗配色', 'info');
    this.notify();
  }

  public setPreviewTintColor(colorNum: number | null): void {
    this.previewTintColor = colorNum;
    this.previewHandle?.setTintColor(colorNum);
    sound.click();
    this.notify();
  }

  private invalidateCharacterRigs(): void {
    for (const rig of this.rigs.values()) {
      rig.dispose?.();
      rig.root.parent?.remove(rig.root);
    }
    this.rigs.clear();
    this.rigsDirty = true;
  }

  public emitExternalToast(text: string, tone: ToastEvent['tone'] = 'info'): void {
    this.emitToast(text, tone);
  }

  public async loadPreviewModel(model: OriginalCharacterId): Promise<void> {
    this.clearPreviewModel();
    const request = this.previewRequest;
    this.previewLoading = true;
    this.previewError = '';
    this.previewAnchor.visible = true;
    this.notify();

    try {
      const handle = await inspectAndMountGlbPreview(
        model,
        this.previewAnchor,
        this.previewRotationDeg,
        this.previewTintColor,
      );
      if (request !== this.previewRequest) {
        handle.dispose();
        return;
      }
      this.previewHandle = handle;
      this.previewLoading = false;
      this.emitToast(
        handle.report.skinnedMeshCount > 0
          ? `骨骼模型检视成功：${handle.report.boneCount} 根骨骼 / ${handle.report.animationNames.length} 条动画`
          : `模型加载成功（静态网格 ${handle.report.meshCount} 个）`,
        'good',
      );
      this.notify();
    } catch (err) {
      if (request !== this.previewRequest) return;
      this.previewLoading = false;
      this.previewError = err instanceof Error ? err.message : '模型加载失败，请核对资源路径或文件格式';
      this.emitToast(`模型加载失败：${this.previewError}`, 'danger');
      this.notify();
    }
  }

  public setPreviewRotationDeg(deg: number): void {
    this.previewRotationDeg = ((deg % 360) + 360) % 360;
    this.previewHandle?.setRotationDeg(this.previewRotationDeg);
    sound.click();
    this.notify();
  }

  public playPreviewClip(index: number): void {
    this.previewHandle?.playClip(index);
    sound.click();
    this.notify();
  }

  private clearPreviewModel(): void {
    this.previewRequest += 1;
    this.previewHandle?.dispose();
    this.previewHandle = null;
    this.previewError = '';
    this.previewLoading = false;
  }

  private discardUnpreparedBoard(): void {
    this.invalidateCharacterRigs();
    this.boardVisuals?.dispose?.();
    this.boardVisuals?.boardGroup.removeFromParent();
    this.boardVisuals?.podiumGroup.removeFromParent();
    this.boardDice?.dispose();
    this.minigameEngine?.dispose();
    this.boardVisuals = null;
    this.boardDice = null;
    this.minigameEngine = null;
    this.boardPrepared = false;
  }

  public retryMatchLoad(): void {
    if (this.phase !== 'loading' || !this.loadError) return;
    if (this.practice) void this.preparePractice(this.practice.game.id);
    else void this.prepareMatch();
  }

  public returnToMainMenu(destination: 'home' | 'practice' = 'home'): void {
    this.itemSelection = null;
    this.clearOnlineBoardMotion();
    this.localSession = null;
    if (this.phase === 'loading' && !this.boardPrepared && !this.practice) this.discardUnpreparedBoard();
    this.practice = null;
    const cancelGeneration = this.preparingGeneration;
    this.preparingGeneration = 0;
    this.preparedGeneration = 0;
    if (cancelGeneration) this.commandSink?.('board_load_cancel', { generation: cancelGeneration });
    const leavingTrial = this.authoritativeBoard !== null && !cancelGeneration;
    this.authoritativeBoard = null;
    if (leavingTrial) this.leavingTrialRoomId = this.trialRoomId;
    this.trialRoomId = '';
    this.onlineMinigame = null;
    this.onlineMinigameGeneration = '';
    this.boardSessions = [];
    this.selfSessionId = '';
    this.matchRequest += 1;
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.loadError = '';
    if (leavingTrial) this.onLeaveBoardTrial?.();
    sound.click();
    this.activeTask = null;
    this.diceRoll = null;
    this.activePrompt = null;
    this.routeChoices = [];
    this.boardLocomotion = 'idle';
    this.boardWalkSpeed = 0;
    this.minigameEngine?.stopAndHide();
    if (this.boardVisuals) {
      this.visuals.boardGroup.visible = false;
      this.visuals.podiumGroup.visible = false;
    }
    for (const rig of this.rigs.values()) rig.root.visible = false;
    this.phase = 'title';
    this.menuView = cancelGeneration ? 'multiplayer' : destination;
    this.previewAnchor.visible = false;
    this.notify();
  }

  public clearInput(): void {
    if (this.authoritativeBoard) {
      this.clearOnlineBoardMotion();
      if (this.boardPrepared && this.phase === 'board_turn') this.syncAllPlayerPositionsImmediate();
    }
    this.minigameEngine?.releaseKeys();
    const mini = this.onlineMinigame;
    if (mini?.phase === 'playing') this.commandSink?.('minigame_input', { generation: mini.generation, tick: mini.simulation.tick, intent: { moveX: 0, moveZ: 0, primary: false, secondary: false } });
  }

  public isBloodTideActive(): boolean {
    return !this.practice && this.bloodTideTurns > 0;
  }

  private emitToast(text: string, tone: ToastEvent['tone'] = 'info'): void {
    this.onToast?.({ text, tone });
  }

  private notify(): void {
    this.onStateChange?.();
  }

  private resetRoster(): void {
    const seats = this.lobbyMatch?.seats.slice().sort((a,b) => this.authoritativeBoard ? a.slot-b.slot : Number(b.self)-Number(a.self) || a.slot-b.slot);
    const roster = seats ? seats.map((seat,id) => {
      const colorHex = COLORS[seat.look.color];
      return {id,name:seat.name,isHuman:this.authoritativeBoard ? seat.self : !seat.bot,colorHex,colorNum:parseInt(colorHex.slice(1),16),accentHex:colorHex};
    }) : CHARACTER_ROSTER;
    this.aiDifficulty.clear();
    seats?.forEach((seat,id) => this.aiDifficulty.set(id,seat.difficulty));
    this.players = roster.map((entry, idx) => {
      const customColor = seats ? undefined : this.customPlayerColors.get(entry.id);
      return {
        id: entry.id,
        name: entry.name,
        isHuman: entry.isHuman,
        colorHex: customColor?.colorHex ?? entry.colorHex,
        colorNum: customColor?.colorNum ?? entry.colorNum,
        accentHex: entry.accentHex,
        partyLook: seats?.[idx]?.look ?? normalizeLook({}, idx),
        hp: GAME_CONFIG.maxHp,
        maxHp: GAME_CONFIG.maxHp,
        keys: GAME_CONFIG.startKeys,
        goblets: 0,
        spawnSlot: seats?.[idx]?.slot ?? idx,
        nodeId: this.graph.startForSlot?.(seats?.[idx]?.slot ?? idx) ?? this.graph.startNode.id,
        isSideSlot: false,
        // Give each player 1 starter item so board combat shines from turn 1
        items: [idx === 0 ? 'wrecking_ball' : NORMAL_ITEM_POOL[(idx + 1) % NORMAL_ITEM_POOL.length]],
        hasCactus: false,
        nukeTurns: 0,
        telemetry: {
          keysGained: GAME_CONFIG.startKeys,
          keysLost: 0,
          damageDealt: 0,
          damageReceived: 0,
          minigamesWon: 0,
          minigamesLost: 0,
        },
      };
    });
  }

  private initPlayersAndScene(): void {
    this.shownPickup = 0;
    this.clearDroppedKeys();
    this.effects.clear();
    for (const nodeId of this.reaperClaims.keys()) this.visuals.setReaperTileColor(nodeId, null);
    this.reaperClaims.clear();
    this.resetRoster();
    for (const p of this.players) {
      const rig = this.rigs.get(p.id) ?? createLobbyCharacter(p.colorNum, p.partyLook);
      rig.root.visible = true;
      rig.root.scale.setScalar(BOARD_CHARACTER_SCALE);
      rig.root.rotation.set(0, 0, 0);
      this.visuals.boardGroup.add(rig.root);
      this.rigs.set(p.id, rig);
      this.hitFlashes.set(p.id, 0);
    }

    this.chestNodeId = this.authoritativeBoard ? this.graph.startNode.id : this.graph.pickChestNode([this.graph.startNode.id]);
    this.weaponCacheNodeId = this.authoritativeBoard ? -1 : this.graph.pickRandomWeaponCacheNode([this.chestNodeId]);
    this.weaponCacheRespawnTurns = 0;
    this.mineKeys = 0;
    this.bloodTideTurns = 0;
    this.wormTurns = 0;
    this.round = 1;
    this.turnOrder = this.players.map((p) => p.id);
    this.nextMinigameIdx = 0;
    this.turnIndex = 0;
    this.lastDiceValue = 0;
    this.remainingSteps = 0;
    this.usedItemThisTurn = false;
    this.itemSelection = null;
    this.activePrompt = null;
    this.routeChoices = [];
    this.boardLocomotion = 'idle';
    this.boardWalkSpeed = 0;
    this.overviewCamera = false;
    this.overviewCenter.set(3, 2, 0);
    this.overviewZoom = 1;
    this.cameraYawOffset = 0;
    this.minigameStandings = [];
    this.awards = [];
    this.winnerId = null;
    this.totalTurnsTaken = 0;
    this.minigamesCompleted = 0;
    this.activeTask = null;
    this.stepDelayTimer = 0;
    this.diceRoll = null;
    this.boardDice?.clear();

    this.visuals.boardGroup.visible = true;
    this.visuals.podiumGroup.visible = false;
    this.minigame.stopAndHide();

    this.placeChestVisual();
    this.placeWeaponCacheVisual();
    this.rebuildStandingPositions();
    this.syncAllPlayerPositionsImmediate();
    this.refreshPathGuide();
  }

  public setPreset(presetId: MatchPreset['id']): void {
    const found = MATCH_PRESETS.find((m) => m.id === presetId);
    if (found) {
      this.preset = found;
      sound.click();
      this.notify();
    }
  }

  public getPreset(): MatchPreset {
    return this.preset;
  }

  public getActivePrompt(): ActivePrompt | null {
    return this.activePrompt;
  }

  public getRouteChoices(): readonly BoardRouteChoice[] {
    return this.phase === 'board_turn' ? this.routeChoices : [];
  }

  public getBoardPlayerPoses() {
    if (this.phase !== 'board_turn') return [];
    const activeId = this.getActivePlayer().id;
    return this.players.map((player) => ({
      id: player.id,
      position: this.rigs.get(player.id)?.root.position.toArray(),
      locomotion: player.id === activeId ? this.onlineDiceRoll ? 'diceJump' : this.boardLocomotion : 'idle',
    }));
  }

  public chooseBoardRoute(index: number): void {
    if (this.authoritativeBoard) {
      const board = this.authoritativeBoard;
      const option = board.branchOptions[index];
      if (this.phase === 'board_turn' && board.turnSessionId === this.selfSessionId && board.phase === 'branch_choice' && option) this.commandSink?.('choose_branch', {to: option.to, ...(board.window ? { windowId: board.window.id } : {})});
      return;
    }
    const choice = this.routeChoices[index];
    if (this.phase !== 'board_turn' || this.turnStep !== 'branch_choice' || !choice) return;
    this.routeChoices = [];
    sound.click();
    if (this.localSession?.state.phase === 'cannon_choice') this.localCommand('board_choice', { choice: choice.edge ? 'fire' : 'stay' });
    else if (choice.edge) this.localCommand('choose_branch', { to: choice.edge.to });
  }

  public getPlayers(): PlayerState[] {
    return this.practice?.players ?? this.players;
  }

  public getActivePlayer(): PlayerState {
    if (this.practice) return this.practice.players[0];
    const id = this.turnOrder[this.turnIndex] ?? 0;
    return this.players[id];
  }

  public toggleOverviewCamera(): void {
    if (this.itemSelection || this.itemFocus) return;
    this.overviewCamera = !this.overviewCamera;
    sound.click();
    this.notify();
  }

  public adjustCameraYaw(deltaRad: number): void {
    this.cameraYawOffset = THREE.MathUtils.clamp(this.cameraYawOffset + deltaRad, -1.1, 1.1);
  }

  public isOverviewCameraActive(): boolean {
    return this.phase === 'board_turn' && !this.itemSelection && !this.itemFocus && this.overviewCamera;
  }

  public panOverview(dx: number, dz: number): void {
    if (!this.isOverviewCameraActive()) return;
    const yaw = this.cameraYawOffset;
    this.overviewCenter.x = THREE.MathUtils.clamp(this.overviewCenter.x + dx * Math.cos(yaw) + dz * Math.sin(yaw), -62, 68);
    this.overviewCenter.z = THREE.MathUtils.clamp(this.overviewCenter.z - dx * Math.sin(yaw) + dz * Math.cos(yaw), -56, 56);
  }

  public scaleOverview(scale: number): void {
    if (!this.isOverviewCameraActive()) return;
    this.overviewZoom = THREE.MathUtils.clamp(this.overviewZoom * scale, 0.4, 1.4);
  }

  public getOverviewWorldPerPixel(height: number): number {
    return 2 * this.camera.position.distanceTo(this.cameraLook) * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / height;
  }

  public launchPractice(id: string, profile: { name: string; look: PartyLook }, aiCount = 0): void {
    if (this.phase !== 'title' || this.menuView !== 'practice' || this.authoritativeBoard) return;
    const game = listPracticeGames().find(m => m.id === id);
    if (!game) { this.emitToast('这款小游戏暂不能练习', 'danger'); return; }
    if (aiCount !== 0 && !supportsPlayers(game, aiCount + 1)) {
      this.emitToast(`本游戏可单人练习，或添加 ${game.minPlayers - 1} 至 ${game.maxPlayers - 1} 个 AI`, 'danger');
      return;
    }
    const players = Array.from({ length: aiCount + 1 }, (_, slot): PlayerState => {
      const look = slot === 0 ? profile.look : normalizeLook({}, profile.look.color + slot);
      const colorHex = COLORS[look.color];
      return {
        id: slot, isHuman: slot === 0, name: slot === 0 ? profile.name : `AI ${slot}`, partyLook: look,
        colorHex, colorNum: parseInt(colorHex.slice(1), 16), accentHex: colorHex,
        hp: GAME_CONFIG.maxHp, maxHp: GAME_CONFIG.maxHp, keys: 0, goblets: 0, items: [],
        nodeId: 0, isSideSlot: false, hasCactus: false, nukeTurns: 0,
        telemetry: { keysGained: 0, keysLost: 0, damageDealt: 0, damageReceived: 0, minigamesWon: 0, minigamesLost: 0 },
      };
    });
    this.practice = { game, players, standings: [] };
    sound.click();
    void this.preparePractice(id);
  }

  private async preparePractice(id: string): Promise<void> {
    this.loadAbort?.abort();
    const abort = new AbortController();
    this.loadAbort = abort;
    const request = ++this.matchRequest;
    this.phase = 'loading';
    this.loadError = '';
    this.notify();
    try {
      const [{ MinigameHost }] = await withLoadDeadline(Promise.all([
        import('../minigames/host'), preloadMinigames([id]),
      ]), abort);
      if (this.disposed || request !== this.matchRequest) return;
      if (!getLoadedMinigame(id)) throw new Error('小游戏资源加载失败');
      this.prepareEnvironment();
      this.minigameEngine ??= new MinigameHost(this.scene);
      await this.enterMinigameIntro();
    } catch (error) {
      if (this.disposed || request !== this.matchRequest) return;
      this.loadError = error instanceof Error ? error.message : '小游戏加载失败';
      this.notify();
    }
  }

  public restartPractice(): void {
    if (!this.practice || (this.phase !== 'minigame_play' && this.phase !== 'minigame_result')) return;
    void this.enterMinigameIntro(true);
  }

  public launchLocalLobby(match: LobbyMatch, checkpoint: MatchCheckpoint | null = null): void {
    if (this.phase !== 'title') return;
    if (match.rules.mode === 'mini' && !listMinigames(match.seats.length).length) {
      this.emitToast('暂无适合当前人数的迷你游戏，请选择图板游戏', 'danger');
      return;
    }
    const sameLooks = this.lobbyMatch && JSON.stringify(this.lobbyMatch.seats.map(seat => seat.look)) === JSON.stringify(match.seats.map(seat => seat.look));
    this.lobbyMatch = match;
    this.checkpoint = checkpoint;
    this.preset = { id:match.rules.rounds===1?'quick':'party', label:match.rules.mode==='mini'?'仅限迷你游戏':'图板游戏', maxRounds:match.rules.rounds, targetGoblets:match.rules.trophies, desc:'' };
    if (!sameLooks) this.invalidateCharacterRigs();
    if (match.rules.map !== this.activeMap) {
      this.clearDroppedKeys();
      this.effects.clear();
      this.reaperClaims.clear();
      if (this.boardVisuals) {
        this.boardVisuals.dispose?.();
        this.boardVisuals.boardGroup.removeFromParent();
        this.boardVisuals.podiumGroup.removeFromParent();
      }
      this.minigameEngine?.dispose();
      this.minigameEngine = null;
      this.boardDice?.dispose();
      this.boardDice = null;
      this.boardVisuals = null;
      this.boardPrepared = false;
      this.graph = new BoardGraph(match.rules.map);
    }
    this.startMatch();
  }

  private writeCheckpoint(): void {
    if (this.practice || !this.lobbyMatch || this.authoritativeBoard) return;
    saveCheckpoint({match:this.lobbyMatch, mineKeys:this.mineKeys, round:this.round, players:this.players, order:this.turnOrder, chest:this.chestNodeId, cache:this.weaponCacheNodeId, games:this.minigamesCompleted, completedTurns:this.totalTurnsTaken, bloodTideTurns:this.bloodTideTurns, wormTurns:this.wormTurns, reaperClaims: [...this.reaperClaims], droppedKeys: this.droppedKeys.map(d => d.state), cacheRespawn: this.weaponCacheRespawnTurns});
  }

  /** Only show the loader while there is actual scene or asset work. */
  public startMatch(): void {
    if (this.phase !== 'title' && this.phase !== 'podium' && this.phase !== 'awards') return;
    // Unlock audio from the user gesture, before the asynchronous load.
    sound.chestFanfare();
    this.menuView = 'home';
    this.previewAnchor.visible = false;
    if (this.boardPrepared && !this.rigsDirty) {
      this.initPlayersAndScene();
      this.enterMatch();
      return;
    }
    void this.prepareMatch();
  }

  private async prepareMatch(): Promise<void> {
    this.loadAbort?.abort();
    const abort = new AbortController();
    this.loadAbort = abort;
    this.loadError = '';
    this.loadBytes = this.loadTotal = 0;
    const request = ++this.matchRequest;
    this.phase = 'loading';
    this.loadStage = this.boardVisuals ? 2 : 0;
    this.notify();
    try {
      await afterNextPaint();
      if (this.disposed || request !== this.matchRequest) return;
      if (!this.boardVisuals) {
        this.prepareEnvironment();
        this.loadStage = 1;
        this.notify();
        await afterNextPaint();
        if (this.disposed || request !== this.matchRequest) return;
        const [{ MinigameHost }] = await withLoadDeadline(Promise.all([
          import('../minigames/host'),
          preloadItems(abort.signal),
          this.authoritativeBoard ? Promise.resolve() : preloadMinigames(listMinigames().map((m) => m.id)),
        ]), abort);
        if (this.disposed || request !== this.matchRequest) return;
        const visuals = buildBoardScene(this.scene, this.graph, { signal: abort.signal, onProgress: (loaded, total) => {
          if (request !== this.matchRequest || abort.signal.aborted) return;
          this.loadBytes = loaded;
          this.loadTotal = total;
          this.notify();
        } });
        void visuals.ready.catch(() => {}); // 下一绘制帧后统一报告失败，避免提前拒绝变为未处理异常。
        this.boardDice = new BoardDice();
        sound.prepareBoardDice();
        visuals.boardGroup.add(this.boardDice.root);
        this.minigameEngine ??= new MinigameHost(this.scene);
        this.boardVisuals = visuals;
      }
      this.loadStage = 2;
      this.notify();
      await afterNextPaint();
      if (this.disposed || request !== this.matchRequest) return;
      this.initPlayersAndScene();
      await withLoadDeadline(Promise.all([this.visuals.ready, this.boardDice?.ready, ...Array.from(this.rigs.values(), (rig) => rig.ready)]), abort);
      if (this.disposed || request !== this.matchRequest) return;
      this.loadStage = 3;
      this.notify();
      await afterNextPaint();
      if (this.disposed || request !== this.matchRequest) return;
      this.updateCamera(0, true);
      this.renderPreparedBoard();
      this.boardPrepared = true;
      this.rigsDirty = false;
      this.enterMatch();
    } catch (error) {
      if (this.disposed || request !== this.matchRequest) return;
      console.error('[Match loading]', error);
      abort.abort();
      this.discardUnpreparedBoard();
      this.loadError = error instanceof Error ? error.message : '资源加载失败';
      if (this.preparingGeneration) {
        this.commandSink?.('board_load_failed', { generation: this.preparingGeneration });
        this.emitToast(`地图准备失败：${this.loadError}；返回大厅后可重新启动重试`, 'danger');
      }
      this.notify();
    }
  }

  private enterMatch(): void {
    if (this.preparingGeneration) {
      this.phase = 'loading';
      this.preparedGeneration = this.preparingGeneration;
      if (!this.preparationReadySent) {
        this.preparationReadySent = true;
        this.commandSink?.('board_load_ready', { generation: this.preparingGeneration });
      }
      this.notify();
      return;
    }
    if (this.authoritativeBoard) {
      this.checkpoint = null;
      this.phase = 'board_turn';
      this.visuals.chestGroup.visible = false;
      this.visuals.weaponCacheGroup.visible = false;
      this.projectOnlineBoard();
      this.updateCamera(0, true);
      return;
    }
    if (this.checkpoint) {
      const saved = this.checkpoint;
      this.checkpoint = null;
      this.round = saved.round;
      this.players = saved.players.map((player, index) => ({ ...player, partyLook: this.players[index].partyLook }));
      this.turnOrder = saved.order;
      this.chestNodeId=saved.chest; this.weaponCacheNodeId=saved.cache;
      this.bloodTideTurns=saved.bloodTideTurns; this.wormTurns=saved.wormTurns;
      this.minigamesCompleted=saved.games; this.nextMinigameIdx=saved.games; this.totalTurnsTaken=saved.completedTurns;
      this.reaperClaims = new Map(saved.reaperClaims ?? []);
      this.weaponCacheRespawnTurns = saved.cacheRespawn ?? 0;
      this.mineKeys = saved.mineKeys ?? 0;
      this.clearDroppedKeys();
      for (const drop of saved.droppedKeys ?? []) {
        const owner = this.players[drop.ownerId], node = owner.nodeId;
        owner.nodeId = drop.nodeId; this.spawnDroppedKeys(owner, drop.amount); owner.nodeId = node;
      }
      this.placeChestVisual(); this.placeWeaponCacheVisual(); this.rebuildStandingPositions(); this.syncAllPlayerPositionsImmediate();
    }
    this.writeCheckpoint();
    if (this.lobbyMatch?.rules.mode === 'mini') {
      this.enterMinigameIntro();
      this.updateCamera(0, true);
      return;
    }
    this.localSession = new GameSession({ map: this.activeMap, mapData: sourceMaps[this.activeMap],
      players: this.players.map(p => ({ sessionId: String(p.id), spawnSlot: p.spawnSlot, slot: this.turnOrder.indexOf(p.id), bot: !p.isHuman })),
      generation: 1, now: () => this.totalTime * 1000, random: Math.random,
      chestKeyCost: GAME_CONFIG.chestKeyCost, operationMs: Number.MAX_SAFE_INTEGER,
    }, { mapData: sourceMaps[this.activeMap], now: () => this.totalTime * 1000, random: () => Math.random(), minDice: GAME_CONFIG.minDice, maxDice: GAME_CONFIG.maxDice });
    this.syncLocalSession();
    this.localSession.state.completedTurns = this.totalTurnsTaken;
    this.localSession.state.mineKeys = this.mineKeys;
    this.localSession.state.round = this.round;
    this.phase = 'board_turn';
    this.updateCamera(0, true);
    this.beginPlayerTurn();
    this.emitToast(`${BOARD_MAPS[this.activeMap].name}开局！目标 ${this.preset.targetGoblets} 座圣杯或 ${this.preset.maxRounds} 回合`, 'gold');
    this.notify();
  }

  /** Restart from settlement/podium (real player input). */
  public get isNetworkMatch(): boolean { return this.authoritativeBoard !== null; }

  public restartMatch(): void {
    if (this.authoritativeBoard) {
      if (this.onlineFinal) this.commandSink?.('match_return_lobby', { generation: this.onlineFinal.generation });
      return;
    }
    this.startMatch();
  }

  private clearDroppedKeys(): void {
    for (const d of this.droppedKeys) {
      this.visuals.boardGroup.remove(d.mesh);
    }
    this.droppedKeys = [];
  }

  private placeChestVisual(): void {
    const node = this.graph.getNode(this.chestNodeId);
    this.visuals.chestGroup.position.set(node.x, node.y, node.z);
    this.visuals.chestGroup.visible = true;
  }

  private placeWeaponCacheVisual(): void {
    if (this.weaponCacheNodeId < 0 || this.weaponCacheRespawnTurns > 0) {
      this.visuals.weaponCacheGroup.visible = false;
      return;
    }
    const node = this.graph.getNode(this.weaponCacheNodeId);
    this.visuals.weaponCacheGroup.position.set(node.x, node.y, node.z);
    this.visuals.weaponCacheGroup.visible = true;
  }

  private getSlotWorldPos(player: PlayerState): THREE.Vector3 {
    return this.standingPositions.get(player.id) ?? this.nodePosition(player.nodeId);
  }

  private nodePosition(id: number): THREE.Vector3 {
    const node = this.graph.getNode(id);
    return new THREE.Vector3(node.x, node.y, node.z);
  }

  private otherStandingPositions(player: PlayerState): THREE.Vector3[] {
    return [...this.standingPositions.entries()].filter(([id]) => id !== player.id).map(([, pos]) => pos);
  }

  private assignStandingPosition(player: PlayerState, position: THREE.Vector3): void {
    this.standingPositions.set(player.id, position);
    player.isSideSlot = position.distanceToSquared(this.nodePosition(player.nodeId)) > 0.01;
  }

  private rebuildStandingPositions(): void {
    this.standingPositions.clear();
    const setupOrder = [...this.players].sort((a, b) => Number(a.isSideSlot) - Number(b.isSideSlot));
    for (const player of setupOrder) {
      const slot = findBoardSlot(this.nodePosition(player.nodeId), this.otherStandingPositions(player));
      this.assignStandingPosition(player, slot);
    }
  }

  private syncAllPlayerPositionsImmediate(keepPositionId?: number): void {
    for (const p of this.players) {
      const rig = this.rigs.get(p.id);
      if (!rig) continue;
      const pos = this.getSlotWorldPos(p);
      if (p.id !== keepPositionId) rig.root.position.copy(pos);
      rig.setCactusVisible(p.hasCactus);
      rig.setNukeState(p.nukeTurns > 0);
      this.highlightPlayer(p.id, rig);
    }
  }

  private refreshPathGuide(chosen?: BoardEdge): void {
    if (this.phase !== 'board_turn') {
      this.visuals.updatePathGuide([]);
      return;
    }
    const active = this.getActivePlayer();
    if (!active.isHuman) {
      this.visuals.updatePathGuide([]);
      return;
    }
    const ids = this.graph.shortestPath(chosen?.to ?? active.nodeId, this.chestNodeId, active.keys - (chosen?.keyCost ?? 0));
    this.visuals.updatePathGuide(chosen ? [active.nodeId, ...ids] : ids);
  }

  // ═══════════════════════════════════════════════════════════
  //  TURN LIFECYCLE
  // ═══════════════════════════════════════════════════════════

  private beginPlayerTurn(): void {
    const p = this.getActivePlayer();
    this.usedItemThisTurn = false;
    this.itemSelection = null;
    this.activePrompt = null;
    this.routeChoices = [];
    this.remainingSteps = 0;
    this.turnStep = 'pre_turn';
    this.syncAllPlayerPositionsImmediate();

    if (this.localSession) {
      this.syncLocalSession();
      const events = preTurn(this.localSession.state, String(p.id), this.extensionDependencies());
      if (this.wormTurns > 0) {
        sound.hit();
      }
      this.presentDamageEvents(events);
      this.projectLocalSession();
    }
    this.refreshPathGuide();

    if (this.localSession) {
      this.syncLocalSession();
      this.localSession.begin({ playerId: String(p.id), order: this.turnOrder.map(String), round: this.round });
    }
    this.turnStep = 'action_choice';
    this.humanAutoTimer = this.lobbyMatch?.rules.turnSeconds ?? (this.preset.id === 'quick' ? 1.15 : 0);
    this.notify();

    if (!p.isHuman) {
      this.stepDelayTimer = this.preset.id === 'quick' ? 0.2 : 0.42;
    }
  }

  private highlightPlayer(id: number, rig: CharacterRig): void {
    const selected = this.itemSelection?.targetId;
    rig.setHighlight(this.phase === 'board_turn' && (selected ?? this.getActivePlayer().id) === id, selected === id);
  }

  private canChooseItem(): boolean {
    return this.phase === 'board_turn' && (this.authoritativeBoard
      ? this.authoritativeBoard.turnSessionId === this.selfSessionId && this.authoritativeBoard.phase === 'await_roll'
      : this.getActivePlayer().isHuman);
  }

  private setSelection(selection: GameSnapshot['itemSelection']): void {
    const board = this.authoritativeBoard;
    if (board?.window) {
      this.commandSink?.('preview_item', { windowId: board.window.id, itemId: selection?.itemId ?? null,
        targetId: selection?.targetId == null ? null : this.boardSessions[selection.targetId] });
      return;
    }
    this.itemSelection = selection;
    this.turnStep = selection ? 'item_targeting' : 'action_choice';
    for (const [id,rig] of this.rigs) this.highlightPlayer(id,rig);
    this.notify();
  }

  public requestUseItem(itemId: ItemId): void {
    if (!this.canChooseItem() || this.turnStep !== 'action_choice') return;
    const p = this.getActivePlayer();
    if ((this.authoritativeBoard?.usedItemThisTurn ?? this.usedItemThisTurn) || p.nukeTurns > 0 || !p.items.includes(itemId)) return;
    const targets = this.itemTargets(itemId);
    const targeted = ITEMS_CATALOG[itemId].targeting === 'select_enemy';
    if ((targeted && !targets.length) || (this.graph.getNode(p.nodeId).type === 'home'
      && ['spring_boots','rocket_skewer','swap_portal'].includes(itemId))) {
      this.emitToast('家园岛只能掷出 7 或 8 点离开', 'info');
      return;
    }
    const targetId = targeted ? targets.find(id=>id > p.id) ?? targets[0] : null;
    sound.click();
    this.setSelection({itemId,targetId});
  }

  private itemTargets(item: ItemId): number[] {
    return this.players.filter(p => p.id !== this.getActivePlayer().id
      && (item !== 'swap_portal' || this.graph.getNode(p.nodeId).type !== 'home')).map(p=>p.id);
  }

  public cycleItemTarget(delta: number): void {
    const selection = this.itemSelection;
    if (!this.canChooseItem() || selection?.targetId == null) return;
    const ids = this.itemTargets(selection.itemId);
    if (!ids.length) return;
    const targetId = ids[(ids.indexOf(selection.targetId) + delta + ids.length) % ids.length];
    if (targetId !== selection.targetId) this.setSelection({...selection,targetId});
  }

  // Screen-space stick direction, measured from the user rather than the previewed player.
  public aimItem(x: number, y: number, commit = false): number | null {
    const selection = this.itemSelection;
    if (!this.canChooseItem() || selection?.targetId == null || Math.hypot(x,y) < .24) return null;
    const yaw = this.cameraYawOffset;
    const dx = x * Math.cos(yaw) + y * Math.sin(yaw);
    const dz = y * Math.cos(yaw) - x * Math.sin(yaw);
    const from = this.getSlotWorldPos(this.getActivePlayer());
    let targetId = selection.targetId, best = -Infinity;
    for (const id of this.itemTargets(selection.itemId)) {
      const pos = this.getSlotWorldPos(this.players[id]);
      const a = pos.x - from.x, b = pos.z - from.z;
      const score = (dx * a + dz * b) / (Math.hypot(a,b) || 1);
      if (score > best) { best = score; targetId = id; }
    }
    if (commit && targetId !== selection.targetId) this.setSelection({...selection,targetId});
    return targetId;
  }

  public confirmItem(): void {
    if (!this.canChooseItem() || !this.itemSelection) return;
    const {itemId,targetId} = this.itemSelection;
    if (this.authoritativeBoard) {
      this.useOnlineItem(itemId,targetId === null ? null : this.boardSessions[targetId]);
      return;
    }
    this.itemSelection = null;
    this.executeItem(this.getActivePlayer(),itemId,targetId === null ? null : this.players[targetId]);
  }

  public cancelPrompt(): void {
    if (this.canChooseItem() && this.itemSelection) {
      this.setSelection(null);
      sound.click();
    }
  }

  public resolvePromptChoice(optionId: string): void {
    if (this.authoritativeBoard || !this.activePrompt) return;
    const kind = this.activePrompt.kind;
    sound.click();

    if (this.localSession && (kind === 'chest' || kind === 'reaper')) {
      this.activePrompt = null;
      this.localCommand('board_choice', { choice: optionId });
      return;
    }

  }

  private executeItem(user: PlayerState, itemId: ItemId, target: PlayerState | null): void {
    if (!this.localSession) return;
    this.syncLocalSession();
    const draft = structuredClone(this.localSession.state);
    let result: ItemResult;
    try { result = useItem(draft, String(user.id), itemId, target ? String(target.id) : null, this.extensionDependencies()); }
    catch {
      this.setSelection(null);
      this.rollDice();
      return;
    }
    Object.assign(this.localSession.state, draft);
    const fromPos = this.getSlotWorldPos(user).clone();
    const targetPos = target ? this.getSlotWorldPos(target).clone() : fromPos;
    // Keep the victim at the impact point until the reaction has played, even on a lethal hit.
    if (!target) {
      this.presentDamageEvents(result.events);
      this.projectLocalSession();
    }
    const def = ITEMS_CATALOG[itemId];
    this.turnStep = 'item_animating';
    this.notify();

    const duration = this.effects.use(itemId, fromPos, targetPos, result.route.map(n=>this.nodePosition(n)));
    if (target) this.focusItem(targetPos, duration);
    if (itemId === 'rocket_skewer') {
      sound.rocket();
      this.emitToast(`${user.name} 骑上火箭串烧直冲宝箱！`, 'gold');
      this.runRocketSkewer(user, result.route, fromPos);
      return;
    }
    if (itemId === 'swap_portal') sound.portal();
    else if (itemId === 'giga_laser') sound.laser();
    else if (itemId === 'health_kit' || itemId === 'cactus_disguise') sound.heal();
    else if (itemId === 'star_pouch' || itemId === 'key_magnet') sound.keyPickup();
    else if (itemId === 'spring_boots') sound.boardDiceJump();
    else if (!result.events.length) sound.hit();
    const detail = itemId === 'spring_boots' ? '下次掷骰额外前进 3 步' : itemId === 'health_kit' ? `生命恢复至 ${user.hp}`
      : itemId === 'key_magnet' || itemId === 'star_pouch' ? `钥匙 +${result.gained}` : target ? `目标：${target.name}` : '护盾已生效';
    this.emitToast(`${user.name} 使用${def.name}，${detail}`, 'gold');
    const started = this.totalTime;
    const impact = this.effects.impactTime(itemId);
    let hitPending = !!target && result.events.length > 0;
    this.activeTask = () => {
      const elapsed = this.totalTime - started;
      if (hitPending && elapsed >= impact) {
        hitPending = false;
        this.presentDamageEvents(result.events);
        if (itemId !== 'giga_laser') sound.hit();
      }
      if (elapsed < duration + (target ? ITEM_HOLD_SECONDS : 0)) return false;
      this.activeTask = null;
      if (target) {
        this.projectLocalSession();
        this.refreshPathGuide();
      }
      this.afterItemFinished(user, def.allowsRollAfterUse);
      return false;
    };
  }

  private runRocketSkewer(user: PlayerState, route: number[], fromPosition: THREE.Vector3): void {
    if (route.length === 0) {
      this.emitToast(`${user.name} 已在宝箱门前，火箭原地熄火！`, 'info');
      this.scheduleAfter(0.45, () => this.afterItemFinished(user, true));
      return;
    }
    let stepIdx = 0;
    this.rigs.get(user.id)!.root.position.copy(fromPosition);

    const rig = this.rigs.get(user.id)!;

    const advanceOne = () => {
      if (stepIdx >= route.length) {
        this.activeTask = null;
        this.refreshPathGuide();
        this.afterItemFinished(user, true);
        return;
      }
      const nextId = route[stepIdx++];
      const from = rig.root.position.clone();
      const targetNode = this.graph.getNode(nextId);
      const occupied = this.otherStandingPositions(user);
      const to = findBoardSlot(this.nodePosition(targetNode.id), occupied);
      const motion = this.makeBoardMotion(rig.root, planBoardWalk(from, to, occupied));

      let elapsed = 0;
      const dur = 0.14;
      this.activeTask = (dt) => {
        elapsed += dt;
        const t = Math.min(1, elapsed / dur);
        motion.sample(t, Math.sin(t * Math.PI) * 0.25, dt);
        if (t >= 1) {
          this.activeTask = null;
          // 仅插值权威路线，不在动画到达时再次结算碰撞、掉落或补给。
          if (stepIdx === route.length) this.assignStandingPosition(user, to);
          advanceOne();
          return false;
        }
        return false;
      };
    };

    advanceOne();
  }

  private afterItemFinished(user: PlayerState, canRoll: boolean): void {
    if (!canRoll) {
      this.finishTurn();
      return;
    }
    this.turnStep = 'action_choice';
    this.humanAutoTimer = this.lobbyMatch?.rules.turnSeconds ?? (this.preset.id === 'quick' ? 0.65 : 0);
    this.notify();
    if (!user.isHuman) {
      this.stepDelayTimer = this.preset.id === 'quick' ? 0.16 : 0.32;
    }
  }

  public useOnlineItem(itemId: string, targetId: string | null): void {
    const board = this.authoritativeBoard;
    if (board?.c2 && board.window && board.turnSessionId === this.selfSessionId)
      this.commandSink?.('use_item', { windowId: board.window.id, itemId, targetId });
  }

  public chooseOnlineInteraction(choice: string): void {
    const board = this.authoritativeBoard;
    if (board?.window && board.turnSessionId === this.selfSessionId) this.commandSink?.('board_choice', { windowId: board.window.id, choice });
  }

  /** Trigger dice roll (real human button / Space key, or AI turn). */
  public rollDice(): void {
    if (this.itemSelection) return;
    if (this.authoritativeBoard) {
      const board = this.authoritativeBoard;
      if (this.phase === 'board_turn' && board.phase === 'await_roll' && board.turnSessionId === this.selfSessionId) this.commandSink?.('roll_dice', board.window ? { windowId: board.window.id } : {});
      return;
    }
    if (this.phase !== 'board_turn' || this.turnStep !== 'action_choice') return;
    this.turnStep = 'rolling';
    this.activePrompt = null;
    this.syncLocalSession();
    if (!this.localSession!.command('roll_dice').ok) return;
    const value = this.localSession!.state.diceValue;
    this.diceRoll = { elapsed: 0, value, revealed: false };
    sound.boardDiceJump();
    this.notify();
  }

  private showRouteChoices(choices: BoardRouteChoice[]): void {
    this.routeChoices = choices;
    this.turnStep = 'branch_choice';
    this.refreshPathGuide();
    this.notify();
  }

  private stepAlongEdge(p: PlayerState, edge: BoardEdge): void {
    const continuingWalk = this.turnStep === 'moving' && this.boardLocomotion === 'walk';
    this.turnStep = 'moving';
    const cannon = edge.moveType === 'cannon';
    const entry = continuingWalk && this.boardWalkEntry?.to === edge.to ? this.boardWalkEntry.control : undefined;
    this.boardWalkEntry = null;
    this.boardLocomotion = cannon ? 'jump' : 'walk';
    if (cannon || !continuingWalk) {
      this.boardWalkSpeed = 0;
      this.walkCarry = 0;
    }
    if (edge.keyCost && edge.keyCost > 0) {
      sound.cannonFire();
      this.emitToast(`${p.name} 花费 ${edge.keyCost} 钥匙发射海盗大炮！`, 'gold');
    }

    const rig = this.rigs.get(p.id)!;
    const from = rig.root.position.clone();
    const targetNode = this.graph.getNode(edge.to);
    const occupied = this.otherStandingPositions(p);
    const to = findBoardSlot(this.nodePosition(edge.to), occupied);
    const points = planBoardWalk(from, to, occupied);
    let curve: THREE.Curve<THREE.Vector3> | null = null;
    if (!cannon && points.length === 2 && !from.equals(to)) {
      const stepsAfterArrival = this.remainingSteps - Number(targetNode.type !== 'path');
      const next = targetNode.edges.length === 1 && targetNode.edges[0];
      if (stepsAfterArrival > 0 && next && next.moveType === 'walk' && edge.to !== this.chestNodeId) {
        const nextPosition = findBoardSlot(this.nodePosition(next.to), occupied);
        const { arrival, departure } = boardWalkControls(from, to, nextPosition);
        if (tryBoardWalkCurve(to, nextPosition, occupied, departure)) {
          curve = tryBoardWalkCurve(from, to, occupied, entry, arrival);
          if (curve) this.boardWalkEntry = { to: next.to, control: departure };
        }
      }
      if (!curve && entry) curve = tryBoardWalkCurve(from, to, occupied, entry);
    }
    const motion = this.makeBoardMotion(rig.root, points, curve);
    let elapsed = 0;
    let distance = this.walkCarry;
    this.walkCarry = 0;

    this.activeTask = (dt) => {
      let t: number;
      if (!cannon) dt *= this.walkRate;
      if (cannon) {
        elapsed += dt;
        t = Math.min(1, elapsed / 1.3);
      } else {
        const previousSpeed = this.boardWalkSpeed;
        this.boardWalkSpeed = Math.min(BOARD_WALK_SPEED, previousSpeed + BOARD_WALK_ACCELERATION * dt);
        distance += (previousSpeed + this.boardWalkSpeed) * 0.5 * dt;
        t = motion.length - distance < 0.002 ? 1 : distance / motion.length;
      }
      motion.sample(t, cannon ? Math.sin(t * Math.PI) * 7 : 0, dt);
      if (t >= 1) {
        this.activeTask = null;
        p.nodeId = edge.to;
        this.assignStandingPosition(p, to);
        this.checkPassWeaponCache(p, edge.to);
        this.localSession!.continue();
        const state = this.localSession!.state;
        const continuing = !cannon && state.phase === 'moving' && state.remainingSteps > 0;
        this.walkCarry = continuing ? Math.max(0, distance - motion.length) : 0;
        this.consumeLocalTurn();
        if (!continuing || this.turnStep !== 'moving' || this.phase !== 'board_turn') {
          this.boardLocomotion = 'idle';
          this.boardWalkSpeed = 0;
        }
        return false;
      }
      return false;
    };
    this.notify();
  }

  private makeBoardMotion(root: THREE.Object3D, points: THREE.Vector3[], curve: THREE.Curve<THREE.Vector3> | null = null) {
    const path = new THREE.CurvePath<THREE.Vector3>();
    if (curve) path.add(curve);
    else {
      for (let i = 1; i < points.length; i++) {
        if (!points[i - 1].equals(points[i])) path.add(new THREE.LineCurve3(points[i - 1], points[i]));
      }
    }
    const length = path.getLength() || 0;
    const ahead = new THREE.Vector3();
    const behind = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const facing = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    return {
      length,
      sample(t: number, lift: number, dt: number) {
        if (length === 0) return;
        path.getPoint(t, root.position);
        root.position.y += lift;
        if (curve) curve.getTangentAt(t, tangent);
        else {
          path.getPoint(Math.min(1, t + 0.04), ahead);
          path.getPoint(Math.max(0, t - 0.04), behind);
          tangent.subVectors(ahead, behind);
        }
        if (tangent.x * tangent.x + tangent.z * tangent.z > 1e-6) {
          facing.setFromAxisAngle(up, Math.atan2(tangent.x, tangent.z));
          root.quaternion.rotateTowards(facing, dt * (curve ? BOARD_WALK_TURN_SPEED : 12));
        }
      },
    };
  }

  private checkPassWeaponCache(p: PlayerState, nodeId: number): void {
    const item = collectAt(this.localSession!.state, String(p.id), nodeId, Math.random) as ItemId | undefined;
    if (item) {
      sound.chestFanfare();
      this.emitToast(`${p.name} 获得武器补给【${ITEMS_CATALOG[item].name}】`, 'gold');
    }
  }

  private resolveLandingTile(p: PlayerState): void {
    this.turnStep = 'resolving_tile';
    const node = this.graph.getNode(p.nodeId);

    this.syncLocalSession();
    const result = landExtension(this.localSession!.state, String(p.id), this.extensionDependencies());
    this.presentDamageEvents(result.events);
    this.projectLocalSession();
    if (node.type === 'item' && result.item) {
      const item = result.item as ItemId;
      sound.keyPickup();
      this.effects.spawnRingBurst(this.getSlotWorldPos(p), 0x4e94d4);
      this.emitToast(`${p.name} 踩中道具格，获得【${ITEMS_CATALOG[item].name}】！`, 'good');
      this.scheduleAfter(0.45, () => this.finishTurn());
      return;
    }

    if (node.type === 'event') {
      if (node.event === 'PirateMapMainBoardEvent') {
        sound.explosion();
        this.emitToast('血潮上涨！位于低地的玩家在回合开始时受到伤害。', 'danger');
      } else if (node.event === 'PostApoclypseMapEvent' && result.events.length) {
        this.scheduleAfter(1.1, () => this.finishTurn());
        return;
      }
      this.scheduleAfter(0.6, () => this.finishTurn());
      return;
    }

    this.scheduleAfter(0.32, () => this.finishTurn());
  }

  private extensionDependencies() {
    return { mapData: sourceMaps[this.activeMap], random: Math.random };
  }

  private presentDamageEvents(events: ItemResult['events']): void {
    for (const event of events) {
      const target = this.players[Number(event.playerId)];
      this.hitFlashes.set(target.id, 1);
      this.effects.spawnRingBurst(this.getSlotWorldPos(target), event.result.blocked ? 0x4f803f : 0xd94841);
      this.emitToast(event.result.blocked ? `${target.name} 的仙人掌抵挡攻击` : `${target.name} -${event.amount} HP${event.result.lethal ? '，已复活' : ''}`, 'danger');
    }
  }

  private spawnDroppedKeys(victim: PlayerState, amount: number): void {
    const node = this.graph.getNode(victim.nodeId);
    const mesh = createDroppedKeyMesh();
    mesh.position.set(node.x, node.y + .26, node.z);
    this.visuals.boardGroup.add(mesh);

    this.droppedKeys.push({
      state: {
        id: this.nextDropKeyId++,
        ownerId: victim.id,
        amount,
        nodeId: victim.nodeId,
        x: mesh.position.x,
        y: mesh.position.y,
        z: mesh.position.z,
      },
      mesh,
    });
  }

  private finishTurn(): void {
    if (this.localSession) {
      this.syncLocalSession();
      if (this.localSession.state.phase === 'extension_pending') this.localSession.continue();
      else this.localSession.endExtension();
      if (this.localSession.advance()) this.consumeLocalTurn();
      return;
    }
  }

  // ═══════════════════════════════════════════════════════════
  //  MINIGAME PHASE & REWARDS
  // ═══════════════════════════════════════════════════════════

  private async enterMinigameIntro(replay = false): Promise<void> {
    const practice = this.practice;
    const request = this.matchRequest;
    const generation = ++this.localMinigameGeneration;
    const current = () => !this.disposed && request === this.matchRequest && generation === this.localMinigameGeneration && !this.authoritativeBoard;
    const failed = (error: unknown) => {
      if (!current()) return;
      console.error('[minigames] 单机小游戏已取消', error);
      this.returnToMainMenu(practice ? 'practice' : 'home');
      this.emitToast(practice ? '练习加载或运行失败，请重新选择小游戏' : '小游戏加载或运行失败，本局未发奖，可从检查点重试', 'danger');
    };
    this.activeTask = null;
    this.startWhenReady = replay;
    this.phase = 'minigame_intro';
    this.activePrompt = null;
    if (this.boardVisuals) this.visuals.boardGroup.visible = false;
    if (practice) practice.standings = [];
    else this.minigameStandings = [];
    try {
      const players = this.getPlayers();
      let chosen = practice?.game;
      if (!chosen) {
        const pool = listMinigames(players.length);
        if (!pool.length) throw new Error('没有支持当前人数的小游戏插件');
        chosen = pool[this.nextMinigameIdx++ % pool.length];
      }
      const settle = practice ? null : createMinigameSettlement(players.map(p => p.id), chosen.scoring, Math.random, chosen.tieBreak);
      this.minigame.start(chosen.id, players, standings => {
        if (!current() || this.phase !== 'minigame_play') return;
        if (practice) {
          practice.standings = standings;
          this.phase = 'minigame_result';
          this.notify();
          return;
        }
        let result;
        try {
          result = settle?.(standings, id => players.find(p => p.id === id));
        } catch (error) {
          failed(error);
          return;
        }
        if (result) this.handleMinigameComplete(result);
      }, {
        // The simulation's practice flag selects solo rules. AI practice still skips board settlement above.
        practice: !!practice && players.length === 1,
        durationSec: !practice && !this.lobbyMatch && this.preset.id === 'quick' ? 5.8 : undefined,
        onError: failed,
      });
      if (practice) this.updateCamera(0, true);
      this.notify();
      await this.minigame.ready();
      if (!current() || this.phase !== 'minigame_intro') return;
      if (this.startWhenReady) this.beginMinigamePlay();
      else this.notify();
    } catch (error) {
      failed(error);
    }
  }

  public beginMinigamePlay(): void {
    if (this.phase !== 'minigame_intro') return;
    if (this.authoritativeBoard) {
      const mini = this.onlineMinigame;
      if (!mini || mini.phase !== 'loading' || mini.ready[this.selfSessionId]) return;
      if (this.onlineMinigameReady !== mini.generation) { this.startWhenReady = true; return; }
      this.commandSink?.('minigame_ready', { generation: mini.generation });
      return;
    }
    if (!this.minigame.beginPlay()) { this.startWhenReady = true; return; }
    this.activeTask = null;
    this.phase = 'minigame_play';
    sound.chestFanfare();
    this.notify();
  }

  private handleMinigameComplete(result: MinigameSettlement): void {
    this.minigamesCompleted += 1;
    this.turnOrder = result.order;
    this.minigameStandings = result.rewards.map(s => ({ ...s, itemAwarded: s.itemAwarded as ItemId | null }));
    this.phase = 'minigame_result';
    sound.chestFanfare();
    this.notify();

    if (!this.lobbyMatch && this.preset.id === 'quick') {
      this.scheduleAfter(1.5, () => {
        if (this.phase === 'minigame_result') {
          this.continueAfterMinigame();
        }
      });
    }
  }

  /** Continue from minigame result screen back to next board round or endgame awards. */
  public continueAfterMinigame(): void {
    if (this.authoritativeBoard) return;
    if (this.phase !== 'minigame_result') return;
    if (this.practice) { this.restartPractice(); return; }
    sound.click();
    this.minigame.stopAndHide();
    if (this.lobbyMatch?.rules.mode === 'mini') {
      if (this.minigamesCompleted >= this.lobbyMatch.rules.minigames) this.enterAwardsPhase();
      else { this.round += 1; this.writeCheckpoint(); this.enterMinigameIntro(); }
      return;
    }
    this.continueBoardRound();
  }

  private continueBoardRound(): void {
    this.visuals.boardGroup.visible = true;

    if (this.round >= this.preset.maxRounds) {
      this.enterAwardsPhase();
      return;
    }

    this.round += 1;
    this.turnIndex = 0;
    this.syncLocalSession();
    roundExtensions(this.localSession!.state, this.extensionDependencies());
    this.projectLocalSession();

    this.phase = 'board_turn';
    this.writeCheckpoint();
    this.beginPlayerTurn();
    this.notify();
  }

  // ═══════════════════════════════════════════════════════════
  //  PUMMEL AWARDS & 3D PODIUM SETTLEMENT
  // ═══════════════════════════════════════════════════════════

  private enterAwardsPhase(): void {
    this.clearOnlineBoardMotion();
    if (this.phase === 'podium' || this.phase === 'awards') return;
    this.activeTask = null;
    this.activePrompt = null;
    this.onlineMinigame = null;
    this.onlineMinigameGeneration = '';
    this.minigame.stopAndHide();
    this.visuals.boardGroup.visible = false;
    this.visuals.podiumGroup.visible = true;

    const final = this.onlineFinal;
    let ranked: PlayerState[];
    if (this.authoritativeBoard && final) {
      for (const p of final.standings) {
        const player = this.players[this.boardSessions.indexOf(p.id)];
        if (player) Object.assign(player, { goblets: p.goblets, keys: p.keys, telemetry: { ...p.telemetry } });
      }
      this.awards = final.awards.map(a => ({ ...a, winnerIds: a.winnerIds.map(id => this.boardSessions.indexOf(id)) }));
      ranked = final.standings.map(p => this.players[this.boardSessions.indexOf(p.id)]);
    } else {
      const result = settleMatch(this.players, this.lobbyMatch?.rules.mode);
      this.awards = result.awards;
      ranked = result.ranked;
    }
    this.winnerId = ranked[0].id;

    this.podiumOrder = ranked;

    ranked.forEach((p, idx) => {
      const rig = this.rigs.get(p.id)!;
      this.visuals.boardGroup.remove(rig.root);
      rig.root.scale.setScalar(idx < 3 ? 1 : .86);
      this.scene.add(rig.root);
      rig.root.position.copy(podiumPlace(idx, ranked.length));
      rig.root.rotation.set(0, 0, 0);
      rig.setCactusVisible(false);
      rig.setNukeState(false);
      rig.setHighlight(idx === 0);
    });

    this.phase = 'podium';
    this.updateCamera(0,true);
    sound.chestFanfare();
    this.notify();
  }

  // ═══════════════════════════════════════════════════════════
  //  AI DECISION LOGIC (Utility AI)
  // ═══════════════════════════════════════════════════════════

  private handleHumanTimeout(): void {
    const p = this.getActivePlayer();
    if (!p.isHuman) return;
    if (this.turnStep === 'action_choice') {
      if (!this.usedItemThisTurn && p.nukeTurns <= 0 && p.items.length > 0 && Math.random() < [0.27,0.65,1][this.aiDifficulty.get(p.id) ?? 2]) {
        const chosenItem = this.pickBestAiItem(p);
        if (chosenItem) {
          const def = ITEMS_CATALOG[chosenItem];
          const target = def.targeting === 'select_enemy' ? this.pickBestAiTarget(p) : null;
          this.executeItem(p, chosenItem, target);
          return;
        }
      }
      this.rollDice();
    } else if (this.turnStep === 'chest_choice') {
      this.resolvePromptChoice('buy');
    } else if (this.turnStep === 'reaper_choice') {
      this.resolvePromptChoice('keys');
    }
  }

  private runAiDecision(): void {
    const p = this.getActivePlayer();
    if (p.isHuman || this.turnStep !== 'action_choice') return;

    if (!this.usedItemThisTurn && p.nukeTurns <= 0 && p.items.length > 0 && Math.random() < [0.27,0.65,1][this.aiDifficulty.get(p.id) ?? 2]) {
      const chosenItem = this.pickBestAiItem(p);
      if (chosenItem) {
        const def = ITEMS_CATALOG[chosenItem];
        if (def.targeting === 'select_enemy') {
          const target = this.pickBestAiTarget(p);
          this.setSelection({itemId:chosenItem,targetId:target.id});
          this.scheduleAfter(.86, () => {
            this.itemSelection = null;
            this.executeItem(p, chosenItem, target);
          });
        } else {
          this.executeItem(p, chosenItem, null);
        }
        return;
      }
    }

    this.rollDice();
  }

  private pickBestAiItem(p: PlayerState): ItemId | null {
    if (p.hp <= 14 && p.items.includes('health_kit')) return 'health_kit';
    if (p.items.includes('giga_laser')) return 'giga_laser';
    if (p.items.includes('nuke_barrel')) return 'nuke_barrel';
    if (p.items.includes('rocket_skewer') && this.graph.shortestDistance(p.nodeId, this.chestNodeId, p.keys) >= 3) {
      return 'rocket_skewer';
    }
    if (p.keys >= 30 && !p.hasCactus && p.items.includes('cactus_disguise')) return 'cactus_disguise';
    if (p.items.includes('boxing_glove')) return 'boxing_glove';
    if (p.items.includes('wrecking_ball')) return 'wrecking_ball';
    if (p.items.includes('key_magnet')) return 'key_magnet';
    if (p.items.includes('star_pouch')) return 'star_pouch';
    if (p.items.includes('spring_boots')) return 'spring_boots';
    if (p.items.includes('swap_portal')) {
      const myDist = this.graph.shortestDistance(p.nodeId, this.chestNodeId, p.keys);
      const leader = this.pickBestAiTarget(p);
      const leaderDist = this.graph.shortestDistance(leader.nodeId, this.chestNodeId, leader.keys);
      if (leaderDist + 3 < myDist) return 'swap_portal';
    }
    return null;
  }

  private pickBestAiTarget(self: PlayerState): PlayerState {
    const enemies = this.players.filter((o) => o.id !== self.id);
    let best = enemies[0];
    let bestScore = -Infinity;
    for (const e of enemies) {
      const score =
        e.goblets * 40 +
        e.keys * 0.65 +
        (e.hp <= 12 ? 15 : 0) +
        Math.random() * 12;
      if (score > bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  // ═══════════════════════════════════════════════════════════
  //  3D VISUAL EFFECTS
  // ═══════════════════════════════════════════════════════════

  private scheduleAfter(sec: number, cb: () => void): void {
    let elapsed = 0;
    this.activeTask = (dt) => {
      elapsed += dt;
      if (elapsed >= sec) {
        this.activeTask = null;
        cb();
        return false;
      }
      return false;
    };
  }

  // ═══════════════════════════════════════════════════════════
  //  FRAME UPDATE & CAMERA CHOREOGRAPHY
  // ═══════════════════════════════════════════════════════════

  public update(dt: number): void {
    const clampedDt = Math.min(dt, 0.05);
    this.totalTime += clampedDt;
    if (this.itemFocus && this.totalTime >= this.itemFocus.until) this.itemFocus = null;

    if (this.phase === 'loading') return;
    if (this.phase === 'title') {
      if (this.menuView === 'model_lab') {
        this.previewHandle?.update(clampedDt);
        if (this.previewPedestal) this.previewPedestal.rotation.y = Math.sin(this.totalTime * 0.6) * 0.04;
        this.updateCamera(clampedDt);
      }
      return;
    }

    // Practice can run from a cold menu without a board, dice or board rigs.
    if (this.practice) {
      if (this.phase !== 'minigame_result') this.minigame.update(clampedDt, this.totalTime);
      if (this.phase === 'minigame_play') this.notify();
      if (this.practice) this.updateCamera(clampedDt);
      return;
    }

    if (this.visuals.boardGroup.visible) {
      this.effects.update(clampedDt);
      for (const d of this.droppedKeys) {
        d.mesh.rotation.y += clampedDt * 2.6;
        d.mesh.position.y = d.state.y + Math.sin(this.totalTime * 4 + d.state.id) * 0.07;
      }
    }

    // 联机帧只播放权威快照，不在客户端执行棋盘规则。
    if (this.authoritativeBoard) {
      if (this.onlineMinigame) this.minigame.update(clampedDt, this.totalTime);
      this.visuals.updateVisuals(this.totalTime, this.overviewCamera, this.mineKeys);
      if (this.phase === 'board_turn' && !this.onlineMinigame && !this.onlineFinal) this.updateOnlineBoardMotion(clampedDt);
      else {
        this.clearOnlineBoardMotion();
        for (const player of this.players) {
          const motion = this.onlineFinal && player.id === this.winnerId ? 'victory' : 'idle';
          this.rigs.get(player.id)?.updateMotion(this.totalTime + player.id * 0.9, motion, 0, 1);
        }
      }
      this.updateCamera(clampedDt);
      return;
    }

    if (this.phase === 'board_turn' && this.localSession && !this.activeTask && !this.diceRoll && this.localSession.advance()) this.consumeLocalTurn();

    // Tick active choreography task
    if (this.activeTask) {
      this.activeTask(clampedDt);
    } else if (this.phase === 'board_turn') {
      const active = this.getActivePlayer();
      if (!active.isHuman && this.turnStep === 'action_choice') {
        this.stepDelayTimer -= clampedDt;
        if (this.stepDelayTimer <= 0) {
          this.runAiDecision();
        }
      } else if (active.isHuman && (this.lobbyMatch ? this.lobbyMatch.rules.turnSeconds > 0 : this.preset.id === 'quick')) {
        // Blitz mode authentic Turn-Length auto timer (player can always act manually earlier)
        if (
          this.turnStep === 'action_choice' || this.turnStep === 'item_targeting' ||
          this.turnStep === 'chest_choice' ||
          this.turnStep === 'reaper_choice'
        ) {
          this.humanAutoTimer -= clampedDt;
          if (this.humanAutoTimer <= 0) {
            if (this.itemSelection) { this.cancelPrompt(); this.rollDice(); }
            else this.handleHumanTimeout();
          }
        }
      }
    }

    if (this.visuals.boardGroup.visible) {
      this.visuals.updateVisuals(this.totalTime, this.overviewCamera, this.mineKeys);
    }

    const active = this.phase === 'board_turn' ? this.getActivePlayer() : null;
    const roll = this.diceRoll;
    const diceJumpExitTime = active ? this.rigs.get(active.id)?.diceJumpExitTime ?? 0 : 0;
    if (roll) roll.elapsed += clampedDt;
    const showDice = this.turnStep === 'action_choice' || (roll && !roll.revealed);
    this.updateBoardDice(clampedDt, active && showDice ? this.rigs.get(active.id)?.root.position : undefined);

    if (this.visuals.boardGroup.visible || this.visuals.podiumGroup.visible) {
      for (const p of this.players) {
        const rig = this.rigs.get(p.id);
        if (!rig || !rig.root.visible) continue;
        const flash = Math.max(0, (this.hitFlashes.get(p.id) ?? 0) - clampedDt * 2.5);
        this.hitFlashes.set(p.id, flash);
        let motion: CharacterMotion = flash > 0 ? 'knockdown' : 'idle';
        if (p.id === active?.id) {
          if (this.turnStep === 'item_targeting') motion = 'aim';
          if (this.turnStep === 'item_animating') motion = 'punch';
          if (roll && roll.elapsed < diceJumpExitTime) motion = 'diceJump';
          if (this.turnStep === 'moving') motion = this.boardLocomotion === 'jump' ? 'fall' : this.boardLocomotion;
        } else if (this.phase === 'podium') {
          motion = p.id === this.winnerId ? 'victory' : 'idle';
        }
        const walkRate = motion === 'walk' ? this.walkRate * this.boardWalkSpeed / BOARD_WALK_SPEED : 1;
        const event = rig.updateMotion(this.totalTime + p.id * 0.9, motion, flash, walkRate);
        if (event === 'diceImpact' && p.id === active?.id && roll && !roll.revealed) {
          roll.revealed = true;
          this.boardDice?.reveal(roll.value, this.camera);
          sound.boardDicePop();
          this.lastDiceValue = roll.value;
          this.remainingSteps = this.localSession?.state.remainingSteps ?? roll.value;
          const bonus = this.remainingSteps - roll.value;
          this.emitToast(`${p.name} 掷出了 ${roll.value} 点！${bonus ? `弹簧靴 +${bonus} 步` : ''}`, 'info');
          this.notify();
        }
      }
    }
    if (active && roll?.revealed && roll.elapsed >= diceJumpExitTime + DICE_JUMP_BLEND.exit) {
      this.diceRoll = null;
      this.turnStep = 'moving';
      this.consumeLocalTurn();
    }

    if (this.phase === 'minigame_intro' || this.phase === 'minigame_play') {
      this.minigame.update(clampedDt, this.totalTime);
      if (this.phase === 'minigame_play') this.notify();
    }

    this.updateCamera(clampedDt);
  }

  private updateCamera(dt: number, snap = false): void {
    let zoom = 1;
    let orthographicHeight: number | undefined;
    if (this.phase === 'title' && this.menuView === 'model_lab') {
      this.camTargetPos.set(-3.4, 2.65, 12.6);
      this.camTargetLook.set(-6.1, 1.25, 7.6);
    } else if (this.phase === 'minigame_intro' || this.phase === 'minigame_play' || this.phase === 'minigame_result') {
      const pose = this.minigame.getCameraPose(this.camera.aspect);
      // An orbit must use the same heading as input, not lerp across the player.
      if (this.minigame.thirdPerson) snap = true;
      this.camTargetPos.copy(pose.pos);
      this.camTargetLook.copy(pose.lookAt);
      zoom = pose.zoom ?? 1;
      orthographicHeight = pose.orthographicHeight;
    } else if (this.phase === 'podium' || this.phase === 'awards') {
      const fit = Math.max(1, .99 / this.camera.aspect);
      this.camTargetPos.set(0, 1.15 + 6.9 * fit, 60 + 12.5 * fit);
      this.camTargetLook.set(0, 1.15, 60);
    } else if (this.isOverviewCameraActive()) {
      const fit = Math.max(1, 1.18 / this.camera.aspect) * this.overviewZoom;
      this.camTargetPos.set(Math.sin(this.cameraYawOffset) * 44 * fit, 154 * fit, Math.cos(this.cameraYawOffset) * 44 * fit).add(this.overviewCenter);
      this.camTargetLook.copy(this.overviewCenter);
    } else {
      const active = this.getActivePlayer();
      const rig = this.rigs.get(this.itemSelection?.targetId ?? active.id);
      const focus = this.itemFocus?.position ?? rig?.root.position ?? new THREE.Vector3();
      const fit = Math.max(1, 0.9 / this.camera.aspect) * (this.turnStep === 'branch_choice' ? 1.15 : 1);
      const dist = 10.35 * fit;
      const yaw = this.cameraYawOffset;
      this.camTargetPos.set(
        focus.x + Math.sin(yaw) * dist,
        focus.y + 10.9 * fit,
        focus.z + Math.cos(yaw) * dist,
      );
      this.camTargetLook.set(focus.x, focus.y + 1.33, focus.z);
    }

    if (orthographicHeight || this.parallelCamera) snap = true;
    if (zoom !== this.camera.zoom) {
      this.camera.zoom = zoom;
      this.camera.updateProjectionMatrix();
      snap = true;
    }
    const lerpRate = snap ? 1 : 1 - Math.exp(-5.5 * dt);
    this.camera.position.lerp(this.camTargetPos, lerpRate);
    this.cameraLook.lerp(this.camTargetLook, lerpRate);
    this.camera.lookAt(this.cameraLook);
    this.camera.updateMatrixWorld();
    // Keep the board's perspective projection intact for picking and the next turn.
    if (orthographicHeight) {
      const half = orthographicHeight / 2, right = half * this.camera.aspect;
      const cam = this.parallelCamera ??= new THREE.OrthographicCamera();
      if (cam.top !== half || cam.right !== right) {
        cam.top = half; cam.bottom = -half;
        cam.left = -right; cam.right = right;
        cam.updateProjectionMatrix();
      }
      cam.position.copy(this.camera.position);
      cam.quaternion.copy(this.camera.quaternion);
      cam.updateMatrixWorld();
    } else this.parallelCamera = undefined;
  }

  public podiumOrder: PlayerState[] = [];

  public getNameAnchors() {
    if (this.phase !== 'board_turn' && this.phase !== 'podium') return [];
    return this.players.flatMap(p => {
      const root = this.rigs.get(p.id)?.root;
      return root?.visible ? [{player:p, position:root.position, height:1.9 * root.scale.y}] : [];
    });
  }

  public getSnapshot(): GameSnapshot & { boardTrial: BoardTrialState | null; boardTrialCanAct: boolean } {
    const active = this.getActivePlayer();
    const players = this.getPlayers();
    const prepared = this.minigameEngine?.prepared ?? false;
    return {
      boardTrial: this.authoritativeBoard,
      boardTrialCanAct: this.authoritativeBoard?.turnSessionId === this.selfSessionId,
      phase: this.phase,
      matchMode: this.practice ? 'practice' : this.lobbyMatch?.rules.mode ?? 'board',
      mapName: this.activeMap,
      minigameLimit: this.practice ? 0 : this.lobbyMatch?.rules.minigames ?? 0,
      boardInitialized: this.boardVisuals !== null,
      loading: this.phase === 'loading' && this.practice
        ? { completed: 0, total: 1, label: `准备练习 · ${this.practice.game.name}`, loadedBytes: 0, totalBytes: 0, error: this.loadError }
        : this.phase === 'loading'
        ? { completed: this.loadStage, total: LOAD_STAGES.length, label: this.preparingGeneration && this.preparationReadySent ? '本机资源已就绪，等待其他玩家' : LOAD_STAGES[this.loadStage], loadedBytes: this.loadBytes, totalBytes: this.loadTotal, error: this.loadError }
        : null,
      menuView: this.menuView,
      modelPreviewActive: this.previewHandle !== null,
      turnStep: this.turnStep,
      presetId: this.preset.id,
      round: this.round,
      maxRounds: this.lobbyMatch?.rules.mode === 'mini' ? this.lobbyMatch.rules.minigames : this.preset.maxRounds,
      targetGoblets: this.preset.targetGoblets,
      activePlayerId: active ? active.id : 0,
      humanPlayerId: this.authoritativeBoard ? this.boardSessions.indexOf(this.selfSessionId) : 0,
      usedItemThisTurn: this.authoritativeBoard?.usedItemThisTurn ?? this.usedItemThisTurn,
      itemSelection: this.itemSelection,
      stepBonus: this.authoritativeBoard?.stepBonus ?? this.localSession?.state.stepBonus ?? 0,
      lastDiceValue: this.lastDiceValue,
      remainingSteps: this.remainingSteps,
      chestNodeId: this.chestNodeId,
      weaponCacheNodeId: this.weaponCacheNodeId,
      weaponCacheRespawnTurns: this.weaponCacheRespawnTurns,
      mineKeys: this.mineKeys,
      bloodTideTurns: this.bloodTideTurns,
      wormTurns: this.wormTurns,
      overviewCamera: this.isOverviewCameraActive(),
      minigameId: this.minigameEngine?.getActiveId() ?? null,
      minigameTimeLeft: this.minigameEngine?.getTimeLeft() ?? 0,
      minigameDuration: this.minigameEngine?.durationSec ?? 0,
      minigamePrepared: prepared,
      minigameReadyIds: this.phase !== 'minigame_intro' ? [] : this.onlineMinigame
        ? this.onlineMinigame.ids.flatMap((id, slot) => this.onlineMinigame!.ready[id] ? [slot] : [])
        : players.filter(p => prepared && (this.practice || !p.isHuman)).map(p => p.id),
      minigameScores: this.phase === 'minigame_play' ? this.minigame.getPlayerScores() : [],
      minigameAliveCount: this.minigameEngine?.getAliveCount() ?? 0,
      minigameScore: this.minigameEngine?.getLocalScore() ?? 0,
      minigameStandings: this.practice?.standings ?? this.minigameStandings,
      awards: this.awards,
      winnerId: this.winnerId,
      totalTurnsTaken: this.totalTurnsTaken,
      minigamesCompleted: this.practice ? 0 : this.minigamesCompleted,
      players: players.map((p) => ({
        id: p.id,
        name: p.name,
        isHuman: p.isHuman,
        hp: p.hp,
        keys: p.keys,
        goblets: p.goblets,
        nodeId: p.nodeId,
        isSideSlot: p.isSideSlot,
        hasCactus: p.hasCactus,
        nukeTurns: p.nukeTurns,
        itemCount: p.items.length,
        items: [...p.items],
      })),
    };
  }

  public dispose(): void {
    this.clearOnlineBoardMotion();
    this.disposed = true;
    this.matchRequest += 1;
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.activeTask = null;
    this.clearPreviewModel();
    for (const rig of this.rigs.values()) {
      rig.dispose?.();
    }
    this.boardVisuals?.dispose?.();
    this.boardDice?.dispose();
    this.minigameEngine?.dispose();
    this.clearDroppedKeys();
    this.effects.clear();
  }
}
