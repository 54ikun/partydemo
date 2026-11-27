import { createLobbyCharacter } from './lobbyCharacter';
import * as THREE from 'three';
import {
  CHARACTER_COLOR_SWATCHES,
  getRuntimeCharacterBaseOverride,
  getSlotAssetPath,
  inspectAndMountGlbPreview,
  isCharacterColorTintEnabled,
  setCharacterColorTintEnabled,
  setRuntimeCharacterBaseOverride,
  type CharacterAnimState,
  type GlbInspectionReport,
  type GlbPreviewHandle,
} from './assetSlots';
import { BoardGraph, createPirateBoardNodes } from './boardGraph';
import { COLORS } from '../../ds/lobby-rules.mjs';
import { saveCheckpoint, type LobbyMatch, type MatchCheckpoint } from './lobbyState';
import type { OnlineRoomView } from '../multiplayer/onlinePartySystem';
import {
  buildPirateBoardScene,
  createDroppedKeyMesh,
  createFloatingDiceMesh,
  createPartyCharacter,
  type BoardVisualHandles,
  type CharacterRig,
} from './realisticArt';
import {
  CHARACTER_ROSTER,
  GAME_CONFIG,
  ITEMS_CATALOG,
  MATCH_PRESETS,
  NORMAL_ITEM_POOL,
  SUPER_ITEM_POOL,
} from './config';
import { MinigameEngine } from './minigameEngine';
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
  MinigameId,
  MinigameStanding,
  PlayerState,
  ReaperClaim,
  ReaperStealMode,
} from './types';

interface TimedFx {
  mesh: THREE.Object3D;
  elapsed: number;
  duration: number;
  update: (t: number, dt: number) => void;
}

interface DroppedKeyVisual {
  state: DroppedKeyState;
  mesh: THREE.Group;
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

export class BoardController {
  public graph = new BoardGraph();
  private activeMap: 'pirate' | 'wreck' = 'pirate';
  private lobbyMatch: LobbyMatch | null = null;
  private checkpoint: MatchCheckpoint | null = null;
  private readonly aiDifficulty = new Map<number, number>();
  private boardVisuals: BoardVisualHandles | null = null;
  private minigameEngine: MinigameEngine | null = null;
  private boardDice: THREE.Mesh | null = null;
  private get visuals(): BoardVisualHandles { return this.boardVisuals!; }
  public get minigame(): MinigameEngine { return this.minigameEngine!; }
  private get diceMesh(): THREE.Mesh { return this.boardDice!; }

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly rigs = new Map<number, CharacterRig>();
  private readonly hitFlashes = new Map<number, number>();

  private phase: GamePhase = 'title';
  private loadStage = 0;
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
  private chestNodeId = 10;
  private weaponCacheNodeId = 8;
  private weaponCacheRespawnTurns = 0;
  private bloodTideTurns = 0;
  private reaperClaims = new Map<number, ReaperClaim>();
  private droppedKeys: DroppedKeyVisual[] = [];
  private nextDropKeyId = 1;

  private lastDiceValue = 0;
  private remainingSteps = 0;
  private usedItemThisTurn = false;
  private pendingItemId: ItemId | null = null;
  private activePrompt: ActivePrompt | null = null;
  private pendingBranchEdges: BoardEdge[] = [];

  private minigameStandings: MinigameStanding[] = [];
  private nextMinigameIdx = 0;
  private awards: AwardResult[] = [];
  private winnerId: number | null = null;
  private totalTurnsTaken = 0;
  private minigamesCompleted = 0;

  private overviewCamera = false;
  private cameraYawOffset = 0;
  private readonly camTargetPos = new THREE.Vector3(0, 16, 18);
  private readonly camTargetLook = new THREE.Vector3(0, 0.5, 0);

  // Async action choreography timers driven purely by real delta time (no runaway setTimeout leaks)
  private activeTask: ((dt: number) => boolean) | null = null;
  private stepDelayTimer = 0;
  private fxList: TimedFx[] = [];
  private totalTime = 0;

  // Event callbacks for UI
  public onStateChange: (() => void) | null = null;
  public onToast: ((ev: ToastEvent) => void) | null = null;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    private readonly prepareEnvironment: () => THREE.Vector3,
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
      const configured = getRuntimeCharacterBaseOverride().path || getSlotAssetPath('characterBase');
      if (configured) {
        void this.loadPreviewModel(configured);
      }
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
    appliedPath: string;
    configuredBasePath: string;
  } {
    return {
      loading: this.previewLoading,
      error: this.previewError,
      rotationDeg: this.previewRotationDeg,
      tintColor: this.previewTintColor,
      colorTintEnabled: isCharacterColorTintEnabled(),
      activeClipIndex: this.previewHandle?.getActiveClipIndex() ?? 0,
      report: this.previewHandle?.report ?? null,
      appliedPath: getRuntimeCharacterBaseOverride().path,
      configuredBasePath: getSlotAssetPath('characterBase'),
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

  public playPreviewState(state: CharacterAnimState): void {
    this.previewHandle?.playState(state);
    sound.click();
    this.notify();
  }

  public applyPreviewModelToParty(): void {
    const report = this.previewHandle?.report;
    if (!report || !report.usableInGame) return;
    setRuntimeCharacterBaseOverride(report.sourcePath, this.previewRotationDeg);
    this.invalidateCharacterRigs();
    sound.chestFanfare();
    this.emitToast('已将骨骼模型试穿到当前派对角色，可直接开始游戏验证跑动与动画！', 'gold');
    this.notify();
  }

  public resetPartyCharacterModel(): void {
    setRuntimeCharacterBaseOverride('', 0);
    this.invalidateCharacterRigs();
    sound.click();
    this.emitToast('已恢复默认写实海盗角色模型', 'info');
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

  public async loadPreviewModel(rawPath: string): Promise<void> {
    this.clearPreviewModel(false);
    const request = this.previewRequest;
    this.previewLoading = true;
    this.previewError = '';
    this.previewAnchor.visible = true;
    this.notify();

    try {
      const handle = await inspectAndMountGlbPreview(
        rawPath,
        this.previewAnchor,
        1.88,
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

  public clearPreviewModel(shouldNotify = true): void {
    this.previewRequest += 1;
    this.previewHandle?.dispose();
    this.previewHandle = null;
    this.previewError = '';
    this.previewLoading = false;
    if (shouldNotify) this.notify();
  }

  public returnToMainMenu(): void {
    sound.click();
    this.activeTask = null;
    this.activePrompt = null;
    this.minigameEngine?.stopAndHide();
    if (this.boardVisuals) {
      this.visuals.boardGroup.visible = false;
      this.visuals.podiumGroup.visible = false;
    }
    for (const rig of this.rigs.values()) rig.root.visible = false;
    this.phase = 'title';
    this.menuView = 'home';
    this.previewAnchor.visible = false;
    this.notify();
  }

  /** 将联机 DS 房间状态实时投影到 3D 棋盘角色与宝箱位置 */
  public applyOnlineRoomState(view: OnlineRoomView | null): void {
    // The lobby reports its own DS state; do not build or mutate a local match for it.
    if (!view || this.phase !== 'title' || this.menuView !== 'multiplayer' || !this.boardVisuals) return;
    if (view.chestNodeId >= 0 && view.chestNodeId < this.graph.nodes.length) {
      this.chestNodeId = view.chestNodeId;
      this.placeChestVisual();
    }
    for (const remote of view.players) {
      const targetPlayer = this.players[remote.slot % this.players.length];
      if (!targetPlayer) continue;
      targetPlayer.nodeId = Math.max(0, Math.min(this.graph.nodes.length - 1, remote.nodeId));
      targetPlayer.hp = remote.hp;
      targetPlayer.keys = remote.keys;
      targetPlayer.goblets = remote.goblets;
    }
    this.syncAllPlayerPositionsImmediate();
  }

  public isBloodTideActive(): boolean {
    return this.bloodTideTurns > 0;
  }

  private emitToast(text: string, tone: ToastEvent['tone'] = 'info'): void {
    this.onToast?.({ text, tone });
  }

  private notify(): void {
    this.onStateChange?.();
  }

  private resetRoster(): void {
    const seats = this.lobbyMatch?.seats.slice().sort((a,b) => Number(b.self)-Number(a.self) || a.slot-b.slot);
    const roster = seats ? seats.map((seat,id) => {
      const colorHex = COLORS[seat.look.color];
      const hat = (['pirate','sailor','crown','bandana'] as const)[seat.look.hat];
      return {id,name:seat.name,isHuman:!seat.bot,colorHex,colorNum:parseInt(colorHex.slice(1),16),accentHex:colorHex,hat};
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
        hat: entry.hat,
        partyLook: seats?.[idx]?.look,
        hp: GAME_CONFIG.maxHp,
        maxHp: GAME_CONFIG.maxHp,
        keys: GAME_CONFIG.startKeys,
        goblets: 0,
        nodeId: 0,
        isSideSlot: idx > 0,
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
    this.clearDroppedKeys();
    this.clearFx();
    for (const nodeId of this.reaperClaims.keys()) this.visuals.setReaperTileColor(nodeId, null);
    this.reaperClaims.clear();
    this.resetRoster();
    for (const p of this.players) {
      const rig = this.rigs.get(p.id) ?? (p.partyLook ? createLobbyCharacter(p.colorNum, p.partyLook) : createPartyCharacter(p.colorNum, p.hat));
      rig.root.visible = true;
      rig.root.rotation.set(0, 0, 0);
      this.visuals.boardGroup.add(rig.root);
      this.rigs.set(p.id, rig);
      this.hitFlashes.set(p.id, 0);
    }

    this.chestNodeId = this.activeMap === 'wreck' ? 21 : 10;
    this.weaponCacheNodeId = this.activeMap === 'wreck' ? 12 : 8;
    this.weaponCacheRespawnTurns = 0;
    this.bloodTideTurns = 0;
    this.round = 1;
    this.turnOrder = this.players.map((p) => p.id);
    this.nextMinigameIdx = 0;
    this.turnIndex = 0;
    this.lastDiceValue = 0;
    this.remainingSteps = 0;
    this.usedItemThisTurn = false;
    this.pendingItemId = null;
    this.activePrompt = null;
    this.pendingBranchEdges = [];
    this.minigameStandings = [];
    this.awards = [];
    this.winnerId = null;
    this.totalTurnsTaken = 0;
    this.minigamesCompleted = 0;
    this.activeTask = null;
    this.stepDelayTimer = 0;
    this.diceMesh.visible = false;

    this.visuals.boardGroup.visible = true;
    this.visuals.podiumGroup.visible = false;
    this.minigame.stopAndHide();

    this.placeChestVisual();
    this.placeWeaponCacheVisual();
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

  public getPlayers(): PlayerState[] {
    return this.players;
  }

  public getActivePlayer(): PlayerState {
    const id = this.turnOrder[this.turnIndex] ?? 0;
    return this.players[id];
  }

  public toggleOverviewCamera(): void {
    this.overviewCamera = !this.overviewCamera;
    sound.click();
    this.notify();
  }

  public adjustCameraYaw(deltaRad: number): void {
    this.cameraYawOffset = THREE.MathUtils.clamp(this.cameraYawOffset + deltaRad, -1.1, 1.1);
  }

  public launchLocalLobby(match: LobbyMatch, checkpoint: MatchCheckpoint | null = null): void {
    if (this.phase !== 'title') return;
    this.lobbyMatch = match;
    this.checkpoint = checkpoint;
    this.preset = { id:match.rules.rounds===1?'quick':'party', label:match.rules.mode==='mini'?'仅限迷你游戏':'图板游戏', maxRounds:match.rules.rounds, targetGoblets:match.rules.trophies, desc:'' };
    this.invalidateCharacterRigs();
    if (match.rules.map !== this.activeMap) {
      this.clearDroppedKeys();
      this.clearFx();
      this.reaperClaims.clear();
      if (this.boardVisuals) {
        this.boardVisuals.dispose?.();
        this.boardVisuals.boardGroup.removeFromParent();
        this.boardVisuals.podiumGroup.removeFromParent();
      }
      this.minigameEngine?.dispose();
      this.minigameEngine = null;
      this.boardVisuals = null;
      this.boardPrepared = false;
      this.activeMap = match.rules.map;
      const nodes = createPirateBoardNodes();
      if (this.activeMap === 'wreck') {
        nodes[1].type = 'skull'; nodes[5].type = 'key';
        nodes[7].type = 'item'; nodes[8].type = 'heal';
        nodes[18].type = 'skull'; nodes[22].type = 'key';
        nodes[5].edges[1].keyCost = 5;
        nodes[5].edges[1].label = '沉船炮台捷径 (-5钥匙)';
      }
      this.graph = new BoardGraph(nodes);
    }
    this.startMatch();
  }

  private writeCheckpoint(): void {
    if (!this.lobbyMatch) return;
    saveCheckpoint({match:this.lobbyMatch, round:this.round, players:this.players, order:this.turnOrder, chest:this.chestNodeId, cache:this.weaponCacheNodeId, games:this.minigamesCompleted, completedTurns:this.totalTurnsTaken});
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
    this.phase = 'loading';
    this.loadStage = this.boardVisuals ? 2 : 0;
    this.notify();
    try {
      await afterNextPaint();
      if (this.disposed) return;
      if (!this.boardVisuals) {
        const sunDirection = this.prepareEnvironment();
        this.loadStage = 1;
        this.notify();
        await afterNextPaint();
        if (this.disposed) return;
        const visuals = buildPirateBoardScene(this.scene, this.graph, sunDirection);
        this.boardDice = createFloatingDiceMesh();
        visuals.boardGroup.add(this.boardDice);
        this.minigameEngine = new MinigameEngine(this.scene);
        this.boardVisuals = visuals;
      }
      this.loadStage = 2;
      this.notify();
      await afterNextPaint();
      if (this.disposed) return;
      this.initPlayersAndScene();
      await Promise.all([this.visuals.ready, ...Array.from(this.rigs.values(), (rig) => rig.ready)]);
      if (this.disposed) return;
      this.loadStage = 3;
      this.notify();
      await afterNextPaint();
      if (this.disposed) return;
      this.updateCamera(0, true);
      this.renderPreparedBoard();
      this.boardPrepared = true;
      this.rigsDirty = false;
      this.enterMatch();
    } catch (error) {
      if (this.disposed) return;
      console.error('[Match loading]', error);
      this.returnToMainMenu();
      this.emitToast('棋盘加载失败，请点击「开始游戏」重试。', 'danger');
    }
  }

  private enterMatch(): void {
    if (this.checkpoint) {
      const saved = this.checkpoint;
      this.checkpoint = null;
      this.round=saved.round; this.players=saved.players; this.turnOrder=saved.order;
      this.chestNodeId=saved.chest; this.weaponCacheNodeId=saved.cache;
      this.minigamesCompleted=saved.games; this.nextMinigameIdx=saved.games; this.totalTurnsTaken=saved.completedTurns;
      this.placeChestVisual(); this.placeWeaponCacheVisual(); this.syncAllPlayerPositionsImmediate();
    }
    this.writeCheckpoint();
    if (this.lobbyMatch?.rules.mode === 'mini') {
      this.enterMinigameIntro();
      this.updateCamera(0, true);
      return;
    }
    this.phase = 'board_turn';
    this.updateCamera(0, true);
    this.beginPlayerTurn();
    this.emitToast(`海盗派对开局！目标：${this.preset.targetGoblets} 座圣杯或 ${this.preset.maxRounds} 回合`, 'gold');
    this.notify();
  }

  /** Restart from settlement/podium (real player input). */
  public restartMatch(): void {
    this.startMatch();
  }

  private clearDroppedKeys(): void {
    for (const d of this.droppedKeys) {
      this.visuals.boardGroup.remove(d.mesh);
    }
    this.droppedKeys = [];
  }

  private clearFx(): void {
    for (const f of this.fxList) {
      this.visuals.fxGroup.remove(f.mesh);
    }
    this.fxList = [];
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
    const node = this.graph.getNode(player.nodeId);
    if (!player.isSideSlot) {
      return new THREE.Vector3(node.x, node.y, node.z);
    }
    const sidePeers = this.players.filter((p) => p.nodeId === player.nodeId && p.isSideSlot);
    const idx = Math.max(0, sidePeers.findIndex((p) => p.id === player.id));
    const angle = (idx / Math.max(1, sidePeers.length)) * Math.PI * 2 - 0.7;
    const rad = sidePeers.length > 4 ? 1.3 : 0.85;
    return new THREE.Vector3(node.x + Math.cos(angle) * rad, node.y, node.z + Math.sin(angle) * rad);
  }

  private syncAllPlayerPositionsImmediate(): void {
    for (const p of this.players) {
      const rig = this.rigs.get(p.id);
      if (!rig) continue;
      const pos = this.getSlotWorldPos(p);
      rig.root.position.copy(pos);
      rig.setCactusVisible(p.hasCactus);
      rig.setNukeState(p.nukeTurns > 0);
      rig.setHighlight(this.phase === 'board_turn' && this.getActivePlayer().id === p.id);
    }
  }

  private claimPrimaryOccupancy(mover: PlayerState): void {
    for (const other of this.players) {
      if (other.id !== mover.id && other.nodeId === mover.nodeId && !other.isSideSlot) {
        other.isSideSlot = true;
      }
    }
    mover.isSideSlot = false;
    this.syncAllPlayerPositionsImmediate();
  }

  private refreshPathGuide(): void {
    if (this.phase !== 'board_turn') {
      this.visuals.updatePathGuide([]);
      return;
    }
    const active = this.getActivePlayer();
    const ids = this.graph.shortestPath(active.nodeId, this.chestNodeId, active.keys);
    const pts = ids.map((id) => {
      const n = this.graph.getNode(id);
      return new THREE.Vector3(n.x, n.y, n.z);
    });
    this.visuals.updatePathGuide(pts);
  }

  // ═══════════════════════════════════════════════════════════
  //  TURN LIFECYCLE
  // ═══════════════════════════════════════════════════════════

  private beginPlayerTurn(): void {
    const p = this.getActivePlayer();
    this.usedItemThisTurn = false;
    this.pendingItemId = null;
    this.activePrompt = null;
    this.remainingSteps = 0;
    this.turnStep = 'pre_turn';
    this.syncAllPlayerPositionsImmediate();
    this.refreshPathGuide();

    // Check Pre-turn hazards: Nuclear Waste DOT & Blood Tide flooding
    let preTurnDamage = 0;
    if (p.nukeTurns > 0) {
      preTurnDamage += 6;
      p.nukeTurns -= 1;
      this.rigs.get(p.id)?.setNukeState(p.nukeTurns > 0);
      this.emitToast(`${p.name} 受到核废料辐射 -6 HP！`, 'danger');
    }
    const curNode = this.graph.getNode(p.nodeId);
    if (this.bloodTideTurns > 0 && curNode.isWaterZone) {
      preTurnDamage += 10;
      this.emitToast(`血潮淹没浅滩！${p.name} -10 HP！`, 'danger');
    }

    if (preTurnDamage > 0) {
      this.applyDamage(p, preTurnDamage, null, true);
    }

    this.turnStep = 'action_choice';
    this.humanAutoTimer = this.lobbyMatch?.rules.turnSeconds ?? (this.preset.id === 'quick' ? 1.15 : 0);
    this.notify();

    if (!p.isHuman) {
      this.stepDelayTimer = this.preset.id === 'quick' ? 0.2 : 0.42;
    }
  }

  /** Human clicks an item in inventory. */
  public requestUseItem(itemId: ItemId): void {
    if (this.phase !== 'board_turn' || this.turnStep !== 'action_choice') return;
    const p = this.getActivePlayer();
    if (!p.isHuman) return;
    if (this.usedItemThisTurn || p.nukeTurns > 0) return;
    if (!p.items.includes(itemId)) return;

    const def = ITEMS_CATALOG[itemId];
    sound.click();

    if (def.targeting === 'select_enemy') {
      const enemies = this.players.filter((o) => o.id !== p.id);
      this.pendingItemId = itemId;
      this.turnStep = 'item_targeting';
      this.activePrompt = {
        kind: 'target',
        title: `选择 ${def.icon} ${def.name} 的目标`,
        subtitle: def.shortDesc,
        itemId,
        options: enemies.map((e) => ({
          id: String(e.id),
          label: `${e.name} (HP ${e.hp}/${e.maxHp} · 🔑${e.keys})`,
          sublabel: e.hasCactus ? '🌵 穿着仙人掌护盾' : `距宝箱 ${this.graph.shortestDistance(e.nodeId, this.chestNodeId, e.keys)} 格`,
          accent: e.colorHex,
        })),
      };
      this.notify();
      return;
    }

    this.executeItem(p, itemId, null);
  }

  public cancelPrompt(): void {
    if (this.turnStep === 'item_targeting') {
      this.pendingItemId = null;
      this.activePrompt = null;
      this.turnStep = 'action_choice';
      sound.click();
      this.notify();
    }
  }

  /** Human selects an option in any active modal prompt (target / branch / chest / reaper). */
  public resolvePromptChoice(optionId: string): void {
    if (!this.activePrompt) return;
    const kind = this.activePrompt.kind;
    const p = this.getActivePlayer();
    sound.click();

    if (kind === 'target' && this.pendingItemId) {
      const targetId = Number(optionId);
      const target = this.players.find((pl) => pl.id === targetId) ?? null;
      const itemToUse = this.pendingItemId;
      this.pendingItemId = null;
      this.activePrompt = null;
      this.executeItem(p, itemToUse, target);
      return;
    }

    if (kind === 'branch') {
      const idx = Number(optionId);
      const edge = this.pendingBranchEdges[idx] ?? this.pendingBranchEdges[0];
      this.activePrompt = null;
      this.pendingBranchEdges = [];
      this.stepAlongEdge(p, edge);
      return;
    }

    if (kind === 'chest') {
      this.activePrompt = null;
      if (optionId === 'buy' && p.keys >= GAME_CONFIG.chestKeyCost) {
        this.claimTreasureChest(p);
      } else {
        this.emitToast(`${p.name} 决定暂不开箱`, 'info');
      }
      this.continueMovementAfterPass(p);
      return;
    }

    if (kind === 'reaper') {
      this.activePrompt = null;
      const mode: ReaperStealMode = optionId === 'hp' ? 'hp' : 'keys';
      this.claimReaperTiles(p, mode);
      this.finishTurn();
    }
  }

  private executeItem(user: PlayerState, itemId: ItemId, target: PlayerState | null): void {
    const idx = user.items.indexOf(itemId);
    if (idx < 0) return;
    user.items.splice(idx, 1);
    this.usedItemThisTurn = true;

    // Using another item strips active cactus disguise (authentic Pummel Party rule)
    if (user.hasCactus && itemId !== 'cactus_disguise') {
      user.hasCactus = false;
      this.rigs.get(user.id)?.setCactusVisible(false);
    }

    const def = ITEMS_CATALOG[itemId];
    this.turnStep = 'item_animating';
    this.notify();

    if (itemId === 'health_kit') {
      sound.heal();
      user.hp = Math.min(user.maxHp, user.hp + 20);
      this.spawnRingBurst(this.getSlotWorldPos(user), 0x48d597);
      this.emitToast(`${user.name} 使用急救包，恢复至 ${user.hp} HP！`, 'good');
      this.scheduleAfter(0.55, () => this.afterItemFinished(user, def.allowsRollAfterUse));
      return;
    }

    if (itemId === 'cactus_disguise') {
      sound.heal();
      user.hasCactus = true;
      this.rigs.get(user.id)?.setCactusVisible(true);
      this.spawnRingBurst(this.getSlotWorldPos(user), 0x4f803f);
      this.emitToast(`${user.name} 套上战术仙人掌伪装！`, 'good');
      this.scheduleAfter(0.5, () => this.afterItemFinished(user, def.allowsRollAfterUse));
      return;
    }

    if (itemId === 'rocket_skewer') {
      sound.rocket();
      this.emitToast(`${user.name} 骑上火箭串烧直冲宝箱！`, 'gold');
      this.runRocketSkewer(user);
      return;
    }

    if (itemId === 'swap_portal' && target) {
      sound.portal();
      if (target.hasCactus) {
        target.hasCactus = false;
        this.rigs.get(target.id)?.setCactusVisible(false);
        this.spawnRingBurst(this.getSlotWorldPos(target), 0x4f803f);
        this.emitToast(`${target.name} 的仙人掌抵挡了交换传送门！`, 'info');
      } else {
        const fromPos = this.getSlotWorldPos(user);
        const toPos = this.getSlotWorldPos(target);
        this.spawnRingBurst(fromPos, 0x8e62c4);
        this.spawnRingBurst(toPos, 0x8e62c4);
        const oldNode = user.nodeId;
        user.nodeId = target.nodeId;
        target.nodeId = oldNode;
        this.syncAllPlayerPositionsImmediate();
        this.refreshPathGuide();
        this.emitToast(`${user.name} 与 ${target.name} 互换了位置！（本回合不可掷骰）`, 'gold');
      }
      this.scheduleAfter(0.75, () => this.afterItemFinished(user, false));
      return;
    }

    if (itemId === 'wrecking_ball' && target) {
      const targetPos = this.getSlotWorldPos(target);
      this.spawnWreckingBallFx(targetPos, () => {
        sound.explosion();
        this.applyDamage(target, 12, user, true);
        this.afterItemFinished(user, def.allowsRollAfterUse);
      });
      this.emitToast(`${user.name} 召唤天降破坏球砸向 ${target.name}！`, 'danger');
      return;
    }

    if (itemId === 'boxing_glove' && target) {
      const startPos = this.getSlotWorldPos(user);
      const endPos = this.getSlotWorldPos(target);
      this.spawnGloveProjectileFx(startPos, endPos, () => {
        sound.explosion();
        this.applyDamage(target, 30, user, true);
        this.afterItemFinished(user, def.allowsRollAfterUse);
      });
      this.emitToast(`${user.name} 轰出致命拳击手套击向 ${target.name}！`, 'danger');
      return;
    }

    if (itemId === 'giga_laser' && target) {
      const endPos = this.getSlotWorldPos(target);
      sound.laser();
      this.spawnLaserFx(endPos, () => {
        this.applyDamage(target, 30, user, true);
        this.afterItemFinished(user, def.allowsRollAfterUse);
      });
      this.emitToast(`${user.name} 启动天基终极激光蒸发 ${target.name}！`, 'danger');
      return;
    }

    if (itemId === 'nuke_barrel' && target) {
      const endPos = this.getSlotWorldPos(target);
      this.spawnRingBurst(endPos, 0x90e038);
      if (target.hasCactus) {
        target.hasCactus = false;
        this.rigs.get(target.id)?.setCactusVisible(false);
        this.emitToast(`${target.name} 的仙人掌挡下了核废料桶！`, 'info');
      } else {
        target.nukeTurns = 2;
        this.rigs.get(target.id)?.setNukeState(true);
        sound.hit();
        this.applyDamage(target, 6, user, true);
        this.emitToast(`${target.name} 惨遭核废料污染！2回合无法用道具！`, 'danger');
      }
      this.scheduleAfter(0.65, () => this.afterItemFinished(user, def.allowsRollAfterUse));
      return;
    }

    this.afterItemFinished(user, def.allowsRollAfterUse);
  }

  private runRocketSkewer(user: PlayerState): void {
    const path = this.graph.shortestPath(user.nodeId, this.chestNodeId, user.keys);
    // Stop 1 tile before chest if chest is within 8 steps, otherwise advance up to 8 steps
    const maxSteps = Math.min(8, Math.max(0, path.length - 2));
    if (maxSteps <= 0) {
      this.emitToast(`${user.name} 已在宝箱门前，火箭原地熄火！`, 'info');
      this.scheduleAfter(0.45, () => this.afterItemFinished(user, true));
      return;
    }
    const route = path.slice(1, 1 + maxSteps);
    let stepIdx = 0;

    // Attach temporary 3D red rocket mesh
    const rocketMesh = new THREE.Mesh(
      new THREE.ConeGeometry(0.32, 1.35, 12),
      new THREE.MeshStandardMaterial({ color: 0xe0523b, roughness: 0.35 }),
    );
    rocketMesh.rotation.x = Math.PI / 2;
    rocketMesh.position.set(0, 0.7, 0.3);
    const rig = this.rigs.get(user.id)!;
    rig.root.add(rocketMesh);

    const advanceOne = () => {
      if (stepIdx >= route.length) {
        this.activeTask = null;
        rig.root.remove(rocketMesh);
        this.claimPrimaryOccupancy(user);
        this.refreshPathGuide();
        this.afterItemFinished(user, true);
        return;
      }
      const nextId = route[stepIdx++];
      const from = rig.root.position.clone();
      const targetNode = this.graph.getNode(nextId);
      const to = new THREE.Vector3(targetNode.x, targetNode.y, targetNode.z);
      rig.root.lookAt(to.x, rig.root.position.y, to.z);

      let elapsed = 0;
      const dur = 0.14;
      this.activeTask = (dt) => {
        elapsed += dt;
        const t = Math.min(1, elapsed / dur);
        rig.root.position.lerpVectors(from, to, t);
        rig.root.position.y += Math.sin(t * Math.PI) * 0.25;
        if (t >= 1) {
          this.activeTask = null;
          user.nodeId = nextId;
          // Hit primary occupant on passed tile (side-slot players are safe!)
          for (const other of this.players) {
            if (other.id !== user.id && other.nodeId === nextId && !other.isSideSlot) {
              sound.hit();
              this.applyDamage(other, 15, user, true);
            }
          }
          this.pickupDroppedKeysAt(user, nextId);
          this.checkPassWeaponCache(user, nextId);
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

  /** Trigger dice roll (real human button / Space key, or AI turn). */
  public rollDice(): void {
    if (this.phase !== 'board_turn' || this.turnStep !== 'action_choice') return;
    const p = this.getActivePlayer();
    this.turnStep = 'rolling';
    this.activePrompt = null;
    this.notify();

    const rolled =
      GAME_CONFIG.minDice +
      Math.floor(Math.random() * (GAME_CONFIG.maxDice - GAME_CONFIG.minDice + 1));
    const rig = this.rigs.get(p.id)!;
    this.diceMesh.visible = true;
    let elapsed = 0;
    let tickAccum = 0;
    const dur = 0.52;

    this.activeTask = (dt) => {
      elapsed += dt;
      tickAccum += dt;
      if (tickAccum >= 0.08) {
        tickAccum = 0;
        sound.diceTick();
      }
      this.diceMesh.position.set(
        rig.root.position.x,
        rig.root.position.y + 2.35 + Math.sin(elapsed * 18) * 0.22,
        rig.root.position.z,
      );
      this.diceMesh.rotation.x += dt * 14;
      this.diceMesh.rotation.y += dt * 11;
      if (elapsed >= dur) {
        this.activeTask = null;
        this.diceMesh.visible = false;
        this.lastDiceValue = rolled;
        this.remainingSteps = rolled;
        this.turnStep = 'moving';
        this.emitToast(`${p.name} 掷出了 ${rolled} 点！`, 'info');
        this.notify();
        this.moveNextStep(p);
        return false;
      }
      return false;
    };
  }

  private moveNextStep(p: PlayerState): void {
    if (this.remainingSteps <= 0) {
      this.claimPrimaryOccupancy(p);
      this.resolveLandingTile(p);
      return;
    }

    const curNode = this.graph.getNode(p.nodeId);
    const availableEdges = curNode.edges.filter((e) => !e.keyCost || p.keys >= e.keyCost);
    const edgesToUse = availableEdges.length > 0 ? availableEdges : [curNode.edges[0]];

    if (edgesToUse.length === 1) {
      this.stepAlongEdge(p, edgesToUse[0]);
      return;
    }

    // Branch choice
    if (p.isHuman) {
      this.turnStep = 'branch_choice';
      this.humanAutoTimer = this.lobbyMatch?.rules.turnSeconds ?? (this.preset.id === 'quick' ? 1.1 : 0);
      this.pendingBranchEdges = edgesToUse;
      this.activePrompt = {
        kind: 'branch',
        title: '选择前进路线',
        subtitle: `剩余步数：${this.remainingSteps} 步`,
        options: edgesToUse.map((e, idx) => {
          const dist = this.graph.shortestDistance(e.to, this.chestNodeId, p.keys - (e.keyCost ?? 0));
          return {
            id: String(idx),
            label: e.label ?? `路线 ${idx + 1}`,
            sublabel: `走向格 #${e.to}（距宝箱约 ${dist} 格）`,
            accent: e.moveType === 'cannon' ? '#d94841' : '#3c7fa6',
          };
        }),
      };
      this.notify();
      return;
    }

    // AI picks branch minimizing distance to chest (with slight preference against flooded tiles when low HP)
    let bestEdge = edgesToUse[0];
    let bestScore = Infinity;
    for (const e of edgesToUse) {
      const dist = this.graph.shortestDistance(e.to, this.chestNodeId, p.keys - (e.keyCost ?? 0));
      const nextNode = this.graph.getNode(e.to);
      const tidePenalty = this.bloodTideTurns > 0 && nextNode.isWaterZone && p.hp <= 15 ? 4 : 0;
      const costPenalty = e.keyCost && p.keys - e.keyCost < GAME_CONFIG.chestKeyCost ? 5 : 0;
      const score = dist + tidePenalty + costPenalty;
      if (score < bestScore) {
        bestScore = score;
        bestEdge = e;
      }
    }
    this.stepAlongEdge(p, bestEdge);
  }

  private stepAlongEdge(p: PlayerState, edge: BoardEdge): void {
    this.turnStep = 'moving';
    if (edge.keyCost && edge.keyCost > 0) {
      p.keys = Math.max(0, p.keys - edge.keyCost);
      sound.cannonFire();
      this.emitToast(`${p.name} 花费 ${edge.keyCost} 钥匙发射海盗大炮！`, 'gold');
    }

    const rig = this.rigs.get(p.id)!;
    const from = rig.root.position.clone();
    const targetNode = this.graph.getNode(edge.to);
    const to = new THREE.Vector3(targetNode.x, targetNode.y, targetNode.z);
    rig.root.lookAt(to.x, rig.root.position.y, to.z);

    let elapsed = 0;
    const isQuick = this.preset.id === 'quick';
    const dur = edge.moveType === 'cannon' ? 0.45 : isQuick ? 0.15 : 0.22;
    const arcHeight = edge.moveType === 'cannon' ? 4.5 : 0.55;

    this.activeTask = (dt) => {
      elapsed += dt;
      const t = Math.min(1, elapsed / dur);
      rig.root.position.lerpVectors(from, to, t);
      rig.root.position.y += Math.sin(t * Math.PI) * arcHeight;
      if (t >= 1) {
        this.activeTask = null;
        p.nodeId = edge.to;
        this.remainingSteps -= 1;
        sound.step();
        this.pickupDroppedKeysAt(p, edge.to);
        this.checkPassWeaponCache(p, edge.to);
        this.refreshPathGuide();
        this.notify();

        // Check OnPass Treasure Chest
        if (edge.to === this.chestNodeId && p.keys >= GAME_CONFIG.chestKeyCost) {
          if (p.isHuman) {
            this.turnStep = 'chest_choice';
            this.humanAutoTimer = this.lobbyMatch?.rules.turnSeconds ?? (this.preset.id === 'quick' ? 1.1 : 0);
            this.activePrompt = {
              kind: 'chest',
              title: '发现海盗宝藏箱！',
              subtitle: `消耗 ${GAME_CONFIG.chestKeyCost} 把钥匙即可兑换 1 座圣杯（当前持有 ${p.keys} 把）`,
              options: [
                { id: 'buy', label: `🏆 立即开箱 (-${GAME_CONFIG.chestKeyCost} 钥匙)`, accent: '#df943f' },
                { id: 'skip', label: '先路过保留钥匙', accent: '#6c7a89' },
              ],
            };
            this.notify();
            return false;
          }
          // AI always buys chest when affordable
          this.claimTreasureChest(p);
        }

        this.continueMovementAfterPass(p);
        return false;
      }
      return false;
    };
  }

  private continueMovementAfterPass(p: PlayerState): void {
    // Check immediate goblet victory mid-turn
    if (p.goblets >= this.preset.targetGoblets) {
      this.enterAwardsPhase();
      return;
    }
    this.moveNextStep(p);
  }

  private claimTreasureChest(p: PlayerState): void {
    p.keys -= GAME_CONFIG.chestKeyCost;
    p.goblets += 1;
    sound.chestFanfare();
    const pos = this.graph.getNode(this.chestNodeId);
    this.spawnRingBurst(new THREE.Vector3(pos.x, pos.y + 0.4, pos.z), 0xffd24d);
    this.emitToast(`🏆 ${p.name} 开启宝箱获得第 ${p.goblets} 座圣杯！`, 'gold');

    // Relocate chest to a fresh distant node
    this.chestNodeId = this.graph.pickRandomChestNode([this.chestNodeId, p.nodeId]);
    this.placeChestVisual();
    this.refreshPathGuide();
    this.notify();
  }

  private checkPassWeaponCache(p: PlayerState, nodeId: number): void {
    if (nodeId !== this.weaponCacheNodeId || this.weaponCacheRespawnTurns > 0) return;
    const superItem = SUPER_ITEM_POOL[Math.floor(Math.random() * SUPER_ITEM_POOL.length)];
    p.items.push(superItem);
    this.weaponCacheRespawnTurns = GAME_CONFIG.weaponCacheRespawnTurns;
    this.weaponCacheNodeId = -1;
    this.placeWeaponCacheVisual();
    sound.chestFanfare();
    this.emitToast(`🔥 ${p.name} 抢到武器补给箱，获得【${ITEMS_CATALOG[superItem].name}】！`, 'gold');
  }

  private pickupDroppedKeysAt(p: PlayerState, nodeId: number): void {
    for (let i = this.droppedKeys.length - 1; i >= 0; i--) {
      const drop = this.droppedKeys[i];
      // Core Pummel Party rule: players CANNOT pick up their own dropped keys!
      if (drop.state.nodeId === nodeId && drop.state.ownerId !== p.id) {
        p.keys += drop.state.amount;
        p.telemetry.keysGained += drop.state.amount;
        this.visuals.boardGroup.remove(drop.mesh);
        this.droppedKeys.splice(i, 1);
        sound.keyPickup();
        this.emitToast(`${p.name} 捡走了地上的 ${drop.state.amount} 把钥匙！`, 'good');
      }
    }
  }

  private resolveLandingTile(p: PlayerState): void {
    this.turnStep = 'resolving_tile';
    const node = this.graph.getNode(p.nodeId);

    if (node.type === 'key') {
      p.keys += 8;
      p.telemetry.keysGained += 8;
      sound.keyPickup();
      this.spawnRingBurst(this.getSlotWorldPos(p), 0xffd24d);
      this.emitToast(`${p.name} 踩中钥匙格，获得 +8 钥匙！`, 'good');
      this.scheduleAfter(0.42, () => this.finishTurn());
      return;
    }

    if (node.type === 'heal') {
      p.hp = Math.min(p.maxHp, p.hp + 12);
      sound.heal();
      this.spawnRingBurst(this.getSlotWorldPos(p), 0x48d597);
      this.emitToast(`${p.name} 踩中治疗格，生命恢复至 ${p.hp} HP`, 'good');
      this.scheduleAfter(0.42, () => this.finishTurn());
      return;
    }

    if (node.type === 'item') {
      const item = NORMAL_ITEM_POOL[Math.floor(Math.random() * NORMAL_ITEM_POOL.length)];
      p.items.push(item);
      sound.keyPickup();
      this.spawnRingBurst(this.getSlotWorldPos(p), 0x4e94d4);
      this.emitToast(`${p.name} 踩中道具格，获得【${ITEMS_CATALOG[item].name}】！`, 'good');
      this.scheduleAfter(0.45, () => this.finishTurn());
      return;
    }

    if (node.type === 'skull') {
      sound.explosion();
      this.emitToast(`💀 ${p.name} 触发海盗骷髅陷阱！`, 'danger');
      this.applyDamage(p, 8, null, true);
      this.scheduleAfter(0.55, () => this.finishTurn());
      return;
    }

    if (node.type === 'event') {
      this.bloodTideTurns = 2;
      sound.explosion();
      this.emitToast(`🌊 血潮警报！未来 2 回合中央浅滩区将上涨扣血！`, 'danger');
      this.scheduleAfter(0.6, () => this.finishTurn());
      return;
    }

    if (node.type === 'reaper') {
      // If chest currently sits on this tile, reaper toll is temporarily suspended
      if (node.id === this.chestNodeId) {
        this.scheduleAfter(0.3, () => this.finishTurn());
        return;
      }
      const claim = this.reaperClaims.get(node.id);
      if (!claim) {
        if (p.isHuman) {
          this.turnStep = 'reaper_choice';
          this.humanAutoTimer = this.lobbyMatch?.rules.turnSeconds ?? (this.preset.id === 'quick' ? 1.1 : 0);
          this.activePrompt = {
            kind: 'reaper',
            title: '死神领地契约',
            subtitle: '你占领了这组死神格！选择后续对手踩中时的掠夺方式：',
            options: [
              { id: 'keys', label: '🔑 吸取 10 把钥匙', sublabel: '对手踩中时向你进贡 10 钥匙', accent: '#df943f' },
              { id: 'hp', label: '❤️ 吸取 8 点生命', sublabel: '对手踩中时扣 8 HP 并为你回血', accent: '#d94841' },
            ],
          };
          this.notify();
          return;
        }
        this.claimReaperTiles(p, p.hp < 18 ? 'hp' : 'keys');
        this.scheduleAfter(0.45, () => this.finishTurn());
        return;
      }

      if (claim.ownerId !== p.id) {
        const owner = this.players[claim.ownerId];
        if (p.hasCactus) {
          p.hasCactus = false;
          this.rigs.get(p.id)?.setCactusVisible(false);
          this.emitToast(`${p.name} 的仙人掌抵挡了 ${owner.name} 的死神领地掠夺！`, 'info');
        } else if (claim.mode === 'keys') {
          const stolen = Math.min(10, p.keys);
          p.keys -= stolen;
          p.telemetry.keysLost += stolen;
          owner.keys += stolen;
          owner.telemetry.keysGained += stolen;
          sound.hit();
          this.emitToast(`死神收租！${p.name} 被 ${owner.name} 吸走 ${stolen} 把钥匙！`, 'danger');
        } else {
          sound.hit();
          this.applyDamage(p, 8, owner, false);
          owner.hp = Math.min(owner.maxHp, owner.hp + 8);
          this.emitToast(`死神吸血！${p.name} 被 ${owner.name} 吸走 8 HP！`, 'danger');
        }
      }
      this.scheduleAfter(0.5, () => this.finishTurn());
      return;
    }

    this.scheduleAfter(0.32, () => this.finishTurn());
  }

  private claimReaperTiles(owner: PlayerState, mode: ReaperStealMode): void {
    const node = this.graph.getNode(owner.nodeId);
    const pairIds = [node.id];
    if (node.pairedReaperId !== undefined) pairIds.push(node.pairedReaperId);
    for (const id of pairIds) {
      this.reaperClaims.set(id, { ownerId: owner.id, mode });
      this.visuals.setReaperTileColor(id, owner.colorHex);
    }
    sound.portal();
    this.emitToast(`${owner.name} 签下死神契约（${mode === 'keys' ? '吸钥匙' : '吸血'}）！`, 'gold');
  }

  private applyDamage(target: PlayerState, amount: number, attacker: PlayerState | null, dropKeys: boolean): void {
    if (amount <= 0) return;

    // Cactus shields against any damage instance
    if (target.hasCactus) {
      target.hasCactus = false;
      this.rigs.get(target.id)?.setCactusVisible(false);
      this.spawnRingBurst(this.getSlotWorldPos(target), 0x4f803f);
      this.emitToast(`${target.name} 的战术仙人掌抵挡了 ${amount} 点伤害！`, 'info');
      return;
    }

    target.hp = Math.max(0, target.hp - amount);
    target.telemetry.damageReceived += amount;
    if (attacker && attacker.id !== target.id) {
      attacker.telemetry.damageDealt += amount;
    }
    this.hitFlashes.set(target.id, 1.0);
    this.spawnRingBurst(this.getSlotWorldPos(target), 0xd94841);

    const isLethal = target.hp <= 0;
    if (dropKeys && target.keys > 0) {
      const ratio = isLethal ? 0.25 : Math.min(1, amount / target.maxHp) * 0.22;
      const dropped = Math.min(target.keys, Math.max(2, Math.round(target.keys * ratio)));
      target.keys -= dropped;
      target.telemetry.keysLost += dropped;
      this.spawnDroppedKeys(target, dropped);
    }

    if (isLethal) {
      const respawnId = this.graph.pickRespawnNode(this.chestNodeId);
      target.hp = target.maxHp;
      target.nodeId = respawnId;
      target.isSideSlot = true;
      this.syncAllPlayerPositionsImmediate();
      this.emitToast(`☠️ ${target.name} 阵亡爆钥匙，被送往远处复活点！`, 'danger');
    }
    this.notify();
  }

  private spawnDroppedKeys(victim: PlayerState, amount: number): void {
    const node = this.graph.getNode(victim.nodeId);
    const mesh = createDroppedKeyMesh();
    const ox = (Math.random() - 0.5) * 0.9;
    const oz = (Math.random() - 0.5) * 0.9;
    mesh.position.set(node.x + ox, node.y + 0.05, node.z + oz);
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
    this.turnStep = 'turn_end';
    this.totalTurnsTaken += 1;

    // Check goblet victory
    const gobletWinner = this.players.find((p) => p.goblets >= this.preset.targetGoblets);
    if (gobletWinner) {
      this.enterAwardsPhase();
      return;
    }

    this.turnIndex += 1;
    if (this.turnIndex < this.turnOrder.length) {
      this.beginPlayerTurn();
      return;
    }

    // All 4 players finished this round → Launch End-of-Round Minigame!
    this.enterMinigameIntro();
  }

  // ═══════════════════════════════════════════════════════════
  //  MINIGAME PHASE & REWARDS
  // ═══════════════════════════════════════════════════════════

  private enterMinigameIntro(): void {
    const pool: MinigameId[] = ['cannon_circle', 'breaking_blocks'];
    const chosen = pool[this.nextMinigameIdx % pool.length];
    this.nextMinigameIdx += 1;

    this.phase = 'minigame_intro';
    this.activePrompt = null;
    this.visuals.boardGroup.visible = false;
    this.minigameStandings = [];
    this.minigame.start(
      chosen,
      this.players,
      (standings) => this.handleMinigameComplete(standings),
      this.preset.id === 'quick' ? 5.8 : 14,
    );
    // Pause minigame ticking until intro finishes or user clicks "Start Minigame"
    this.minigame.group.visible = true;
    this.notify();

    this.scheduleAfter(this.preset.id === 'quick' ? 0.85 : 2.0, () => {
      if (this.phase === 'minigame_intro') {
        this.beginMinigamePlay();
      }
    });
  }

  public beginMinigamePlay(): void {
    if (this.phase !== 'minigame_intro') return;
    this.activeTask = null;
    this.phase = 'minigame_play';
    sound.chestFanfare();
    this.notify();
  }

  private handleMinigameComplete(standings: MinigameStanding[]): void {
    this.minigamesCompleted += 1;
    const keyLadder = [15, 10, 6, 3];

    // Fair non-inverted tiered item assignment (per v1.13.4 rule)
    const itemByRank = new Map<number, ItemId>();
    for (const rank of [1, 2, 3]) {
      const eligible = NORMAL_ITEM_POOL.filter((id) => ITEMS_CATALOG[id].minigameMinRank <= rank);
      if (eligible.length > 0) {
        itemByRank.set(rank, eligible[Math.floor(Math.random() * eligible.length)]);
      }
    }

    for (const s of standings) {
      const player = this.players[s.playerId];
      const keysEarned = keyLadder[Math.min(keyLadder.length - 1, s.rank - 1)] ?? 3;
      const itemEarned = s.rank <= 3 ? (itemByRank.get(s.rank) ?? null) : null;
      s.keysAwarded = keysEarned;
      s.itemAwarded = itemEarned;

      player.keys += keysEarned;
      player.telemetry.keysGained += keysEarned;
      if (itemEarned) player.items.push(itemEarned);
      if (s.rank === 1) player.telemetry.minigamesWon += 1;
      if (s.rank === this.players.length) player.telemetry.minigamesLost += 1;
    }

    // Minigame placement determines next round turn order
    this.turnOrder = standings.map((s) => s.playerId);
    this.minigameStandings = standings;
    this.phase = 'minigame_result';
    sound.chestFanfare();
    this.notify();

    if (this.preset.id === 'quick') {
      this.scheduleAfter(1.5, () => {
        if (this.phase === 'minigame_result') {
          this.continueAfterMinigame();
        }
      });
    }
  }

  /** Continue from minigame result screen back to next board round or endgame awards. */
  public continueAfterMinigame(): void {
    if (this.phase !== 'minigame_result') return;
    sound.click();
    this.minigame.stopAndHide();
    if (this.lobbyMatch?.rules.mode === 'mini') {
      if (this.minigamesCompleted >= this.lobbyMatch.rules.minigames) this.enterAwardsPhase();
      else { this.round += 1; this.writeCheckpoint(); this.enterMinigameIntro(); }
      return;
    }
    this.visuals.boardGroup.visible = true;

    if (this.round >= this.preset.maxRounds) {
      this.enterAwardsPhase();
      return;
    }

    this.round += 1;
    this.turnIndex = 0;
    if (this.bloodTideTurns > 0) this.bloodTideTurns -= 1;
    if (this.weaponCacheRespawnTurns > 0) {
      this.weaponCacheRespawnTurns -= 1;
      if (this.weaponCacheRespawnTurns === 0) {
        this.weaponCacheNodeId = this.graph.pickRandomWeaponCacheNode([this.chestNodeId]);
        this.placeWeaponCacheVisual();
        this.emitToast('🔫 武器补给箱已重新空降海盗岛！', 'gold');
      }
    }

    this.phase = 'board_turn';
    this.writeCheckpoint();
    this.beginPlayerTurn();
    this.notify();
  }

  // ═══════════════════════════════════════════════════════════
  //  PUMMEL AWARDS & 3D PODIUM SETTLEMENT
  // ═══════════════════════════════════════════════════════════

  private enterAwardsPhase(): void {
    this.activeTask = null;
    this.activePrompt = null;
    this.minigame.stopAndHide();
    this.visuals.boardGroup.visible = false;
    this.visuals.podiumGroup.visible = true;

    const pickMax = (getter: (p: PlayerState) => number): { winners: number[]; val: number } => {
      let best = -1;
      let winners: number[] = [];
      for (const p of this.players) {
        const v = getter(p);
        if (v > best) {
          best = v;
          winners = [p.id];
        } else if (v === best) {
          winners.push(p.id);
        }
      }
      return { winners, val: best };
    };

    if (this.lobbyMatch?.rules.mode === 'mini') {
      for (const p of this.players) p.goblets = p.telemetry.minigamesWon;
    }
    const dmg = pickMax((p) => p.telemetry.damageDealt);
    const keys = pickMax((p) => p.telemetry.keysGained);
    const mg = pickMax((p) => p.telemetry.minigamesWon);

    this.awards = [
      { id: 'most_damage', title: '拳王争霸奖', desc: '造成总伤害最高 (+1 圣杯)', winnerIds: dmg.winners, statValue: dmg.val },
      { id: 'most_keys', title: '宝藏大亨奖', desc: '累计获得钥匙最多 (+1 圣杯)', winnerIds: keys.winners, statValue: keys.val },
      { id: 'most_minigames', title: '竞技之星奖', desc: '迷你游戏胜场最多 (+1 圣杯)', winnerIds: mg.winners, statValue: mg.val },
    ];

    for (const a of this.lobbyMatch?.rules.mode === 'mini' ? [] : this.awards) {
      for (const wid of a.winnerIds) {
        this.players[wid].goblets += 1;
      }
    }

    // Final rankings: Goblets DESC, then Keys DESC
    const ranked = [...this.players].sort((a, b) => {
      if (b.goblets !== a.goblets) return b.goblets - a.goblets;
      return b.keys - a.keys;
    });
    this.winnerId = ranked[0].id;

    // Move character rigs onto the 3D podium stands (4th goes into pirate cage!)
    const podiumCoords = [
      new THREE.Vector3(0, 1.5, 60),
      new THREE.Vector3(-2.0, 1.0, 60),
      new THREE.Vector3(2.0, 0.65, 60),
      new THREE.Vector3(4.1, 0.14, 60.6),
    ];

    ranked.forEach((p, idx) => {
      const rig = this.rigs.get(p.id)!;
      this.visuals.boardGroup.remove(rig.root);
      this.scene.add(rig.root);
      rig.root.position.copy(podiumCoords[idx] ?? new THREE.Vector3((idx - 5.5) * 1.55, 0.1, 57.1));
      rig.root.rotation.set(0, 0, 0);
      rig.setCactusVisible(false);
      rig.setNukeState(false);
      rig.setHighlight(idx === 0);
    });

    this.phase = 'podium';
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
    } else if (this.turnStep === 'branch_choice') {
      this.resolvePromptChoice('0');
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
          this.executeItem(p, chosenItem, target);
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

  private spawnRingBurst(pos: THREE.Vector3, colorHex: number): void {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.25, 0.52, 20),
      new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, pos.y + 0.14, pos.z);
    this.visuals.fxGroup.add(mesh);
    this.fxList.push({
      mesh,
      elapsed: 0,
      duration: 0.45,
      update: (t) => {
        const s = 1 + t * 3.4;
        mesh.scale.set(s, s, 1);
        (mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
      },
    });
  }

  private spawnWreckingBallFx(targetPos: THREE.Vector3, onImpact: () => void): void {
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.65, 16, 14),
      new THREE.MeshStandardMaterial({ color: 0x343942, roughness: 0.3, metalness: 0.78 }),
    );
    ball.castShadow = true;
    ball.position.set(targetPos.x, targetPos.y + 9.5, targetPos.z);
    this.visuals.fxGroup.add(ball);

    let elapsed = 0;
    const dur = 0.45;
    this.activeTask = (dt) => {
      elapsed += dt;
      const t = Math.min(1, elapsed / dur);
      ball.position.y = THREE.MathUtils.lerp(targetPos.y + 9.5, targetPos.y + 0.65, t * t);
      if (t >= 1) {
        this.visuals.fxGroup.remove(ball);
        this.activeTask = null;
        onImpact();
        return false;
      }
      return false;
    };
  }

  private spawnGloveProjectileFx(fromPos: THREE.Vector3, toPos: THREE.Vector3, onImpact: () => void): void {
    const glove = new THREE.Mesh(
      new THREE.SphereGeometry(0.48, 14, 12),
      new THREE.MeshStandardMaterial({ color: 0xd93831, roughness: 0.42 }),
    );
    glove.scale.set(1.0, 0.9, 1.3);
    glove.position.set(fromPos.x, fromPos.y + 0.9, fromPos.z);
    this.visuals.fxGroup.add(glove);

    let elapsed = 0;
    const dur = 0.42;
    this.activeTask = (dt) => {
      elapsed += dt;
      const t = Math.min(1, elapsed / dur);
      glove.position.lerpVectors(
        new THREE.Vector3(fromPos.x, fromPos.y + 0.9, fromPos.z),
        new THREE.Vector3(toPos.x, toPos.y + 0.9, toPos.z),
        t,
      );
      if (t >= 1) {
        this.visuals.fxGroup.remove(glove);
        this.activeTask = null;
        onImpact();
        return false;
      }
      return false;
    };
  }

  private spawnLaserFx(targetPos: THREE.Vector3, onImpact: () => void): void {
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.48, 16, 14),
      new THREE.MeshBasicMaterial({ color: 0xff304f, transparent: true, opacity: 0.92 }),
    );
    beam.position.set(targetPos.x, targetPos.y + 8, targetPos.z);
    this.visuals.fxGroup.add(beam);

    let elapsed = 0;
    const dur = 0.5;
    this.activeTask = (dt) => {
      elapsed += dt;
      const t = Math.min(1, elapsed / dur);
      const pulse = 1 + Math.sin(t * Math.PI * 5) * 0.28;
      beam.scale.set(pulse, 1, pulse);
      if (t >= 1) {
        this.visuals.fxGroup.remove(beam);
        this.activeTask = null;
        onImpact();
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

    if (this.phase === 'loading') return;
    if (this.phase === 'title') {
      if (this.menuView === 'model_lab') {
        this.previewHandle?.update(clampedDt);
        if (this.previewPedestal) this.previewPedestal.rotation.y = Math.sin(this.totalTime * 0.6) * 0.04;
        this.updateCamera(clampedDt);
      }
      return;
    }

    // Update FX
    for (let i = this.fxList.length - 1; i >= 0; i--) {
      const f = this.fxList[i];
      f.elapsed += clampedDt;
      const t = Math.min(1, f.elapsed / f.duration);
      f.update(t, clampedDt);
      if (t >= 1) {
        this.visuals.fxGroup.remove(f.mesh);
        this.fxList.splice(i, 1);
      }
    }

    // Rotate dropped keys
    for (const d of this.droppedKeys) {
      d.mesh.rotation.y += clampedDt * 2.6;
      d.mesh.position.y = d.state.y + Math.sin(this.totalTime * 4 + d.state.id) * 0.07;
    }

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
          this.turnStep === 'action_choice' ||
          this.turnStep === 'branch_choice' ||
          this.turnStep === 'chest_choice' ||
          this.turnStep === 'reaper_choice'
        ) {
          this.humanAutoTimer -= clampedDt;
          if (this.humanAutoTimer <= 0) {
            this.handleHumanTimeout();
          }
        }
      }
    }

    // Update board visuals & character idles
    this.visuals.updateVisuals(this.totalTime, this.bloodTideTurns > 0);
    for (const p of this.players) {
      const rig = this.rigs.get(p.id);
      if (!rig) continue;
      const flash = Math.max(0, (this.hitFlashes.get(p.id) ?? 0) - clampedDt * 2.5);
      this.hitFlashes.set(p.id, flash);
      const isMoving = this.phase === 'board_turn' && this.getActivePlayer().id === p.id && this.turnStep === 'moving';
      const nodeY = this.graph.nodes[p.nodeId]?.y ?? 0.5;
      const isAirborneHop = isMoving && rig.root.position.y > nodeY + 0.35;
      const isPodiumChampion = this.phase === 'podium' && p.id === this.winnerId;
      rig.updateIdle(
        this.totalTime + p.id * 0.9,
        isMoving,
        flash,
        isAirborneHop || isPodiumChampion,
      );
    }

    // Tick minigame when active
    if (this.phase === 'minigame_play') {
      this.minigame.update(clampedDt, this.totalTime);
      this.notify();
    }

    this.updateCamera(clampedDt);
  }

  private updateCamera(dt: number, snap = false): void {
    if (this.phase === 'title' && this.menuView === 'model_lab') {
      this.camTargetPos.set(-3.4, 2.65, 12.6);
      this.camTargetLook.set(-6.1, 1.25, 7.6);
    } else if (this.phase === 'minigame_intro' || this.phase === 'minigame_play' || this.phase === 'minigame_result') {
      const pose = this.minigame.getCameraPose();
      this.camTargetPos.copy(pose.pos);
      this.camTargetLook.copy(pose.lookAt);
    } else if (this.phase === 'podium' || this.phase === 'awards') {
      this.camTargetPos.set(0.7, 4.8, 69.5);
      this.camTargetLook.set(0.7, 1.4, 60);
    } else if (this.overviewCamera) {
      this.camTargetPos.set(Math.sin(this.cameraYawOffset) * 22, 22.5, Math.cos(this.cameraYawOffset) * 21);
      this.camTargetLook.set(0, 0.3, 0);
    } else {
      const active = this.getActivePlayer();
      const rig = this.rigs.get(active.id);
      const focus = rig ? rig.root.position : new THREE.Vector3();
      const dist = 12.2;
      this.camTargetPos.set(
        focus.x + Math.sin(this.cameraYawOffset) * dist,
        focus.y + 10.6,
        focus.z + Math.cos(this.cameraYawOffset) * dist,
      );
      this.camTargetLook.set(focus.x, focus.y + 0.7, focus.z);
    }

    const lerpRate = snap ? 1 : 1 - Math.exp(-5.5 * dt);
    this.camera.position.lerp(this.camTargetPos, lerpRate);
    this.camera.lookAt(this.camTargetLook);
  }

  public getSnapshot(): GameSnapshot {
    const active = this.getActivePlayer();
    return {
      phase: this.phase,
      matchMode: this.lobbyMatch?.rules.mode ?? 'board',
      mapName: this.activeMap,
      minigameLimit: this.lobbyMatch?.rules.minigames ?? 0,
      boardInitialized: this.boardVisuals !== null,
      loading: this.phase === 'loading'
        ? { completed: this.loadStage, total: LOAD_STAGES.length, label: LOAD_STAGES[this.loadStage] }
        : null,
      menuView: this.menuView,
      modelPreviewActive: this.previewHandle !== null,
      turnStep: this.turnStep,
      presetId: this.preset.id,
      round: this.round,
      maxRounds: this.lobbyMatch?.rules.mode === 'mini' ? this.lobbyMatch.rules.minigames : this.preset.maxRounds,
      targetGoblets: this.preset.targetGoblets,
      activePlayerId: active ? active.id : 0,
      humanPlayerId: 0,
      lastDiceValue: this.lastDiceValue,
      remainingSteps: this.remainingSteps,
      chestNodeId: this.chestNodeId,
      weaponCacheNodeId: this.weaponCacheNodeId,
      weaponCacheRespawnTurns: this.weaponCacheRespawnTurns,
      bloodTideTurns: this.bloodTideTurns,
      overviewCamera: this.overviewCamera,
      minigameId: this.minigameEngine?.getActiveId() ?? null,
      minigameTimeLeft: this.minigameEngine?.getTimeLeft() ?? 0,
      minigameAliveCount: this.minigameEngine?.getAliveCount() ?? 0,
      minigameStandings: this.minigameStandings,
      awards: this.awards,
      winnerId: this.winnerId,
      totalTurnsTaken: this.totalTurnsTaken,
      minigamesCompleted: this.minigamesCompleted,
      players: this.players.map((p) => ({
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
    this.disposed = true;
    this.activeTask = null;
    this.clearPreviewModel(false);
    for (const rig of this.rigs.values()) {
      rig.dispose?.();
    }
    this.boardVisuals?.dispose?.();
    this.minigameEngine?.dispose();
    this.clearDroppedKeys();
    this.clearFx();
  }
}
