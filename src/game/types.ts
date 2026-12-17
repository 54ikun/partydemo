import type { PartyLook } from '../../ds/lobby-rules.mjs';

export type GamePhase =
  | 'loading'
  | 'title'
  | 'board_turn'
  | 'minigame_intro'
  | 'minigame_play'
  | 'minigame_result'
  | 'awards'
  | 'podium';

export type MainMenuView = 'home' | 'practice' | 'local_lobby' | 'singleplayer' | 'multiplayer' | 'model_lab' | 'rules';

export type BoardTurnStep =
  | 'pre_turn'
  | 'action_choice'
  | 'item_targeting'
  | 'item_animating'
  | 'rolling'
  | 'moving'
  | 'branch_choice'
  | 'chest_choice'
  | 'reaper_choice'
  | 'resolving_tile'
  | 'turn_end';

export type BoardNodeType =
  | 'path'
  | 'start'
  | 'key'
  | 'heal'
  | 'item'
  | 'skull'
  | 'event'
  | 'warp'
  | 'spring'
  | 'reaper'
  | 'graveyard' | 'fortune' | 'home' | 'exit' | 'entry' | 'prize' | 'ice';

export type EdgeMoveType = 'walk' | 'cannon';

export interface BoardEdge {
  to: number;
  moveType: EdgeMoveType;
  keyCost?: number;
}

export interface BoardNode {
  id: number;
  x: number;
  y: number;
  z: number;
  name: string;
  type: BoardNodeType;
  event?: string;
  eventObject?: string;
  amount: number;
  isWaterZone?: boolean;
  canSpawnChest: boolean;
  canSpawnWeaponCache: boolean;
  edges: BoardEdge[];
}

export type ItemId =
  | 'key_magnet'
  | 'star_pouch'
  | 'spring_boots'
  | 'boxing_glove'
  | 'health_kit'
  | 'wrecking_ball'
  | 'rocket_skewer'
  | 'swap_portal'
  | 'cactus_disguise'
  | 'giga_laser'
  | 'nuke_barrel';

export type ItemTargeting = 'self' | 'select_enemy' | 'auto_path' | 'nearest_enemy';

export interface ItemDefinition {
  id: ItemId;
  name: string;
  shortDesc: string;
  icon: string;
  accentColor: string;
  isSuper: boolean;
  targeting: ItemTargeting;
  allowsRollAfterUse: boolean;
  minigameMinRank: number; // 普通道具进入奖励池的起始名次；0 表示不参与
}

export type ReaperStealMode = 'hp' | 'keys';

export interface ReaperClaim {
  ownerId: number;
  mode: ReaperStealMode;
}

export interface PlayerTelemetry {
  keysGained: number;
  keysLost: number;
  damageDealt: number;
  damageReceived: number;
  minigamesWon: number;
  minigamesLost: number;
}

export interface PlayerState {
  spawnSlot?: number;
  id: number;
  name: string;
  isHuman: boolean;
  colorHex: string;
  colorNum: number;
  accentHex: string;
  partyLook: PartyLook;
  hp: number;
  maxHp: number;
  keys: number;
  goblets: number;
  nodeId: number;
  isSideSlot: boolean;
  items: ItemId[];
  hasCactus: boolean;
  nukeTurns: number;
  telemetry: PlayerTelemetry;
}

export interface DroppedKeyState {
  id: number;
  ownerId: number;
  amount: number;
  nodeId: number;
  x: number;
  y: number;
  z: number;
}

/** 对应 src/minigames/plugins 下的插件目录名。 */
export type MinigameId = string;

export interface MinigameStanding {
  playerId: number;
  rank: number;
  survivedSec: number;
  eliminated: boolean;
  jumps?: number;
  /** 仅 scoring 为 score 的小游戏提供。 */
  score?: number;
  keysAwarded: number;
  itemAwarded: ItemId | null;
}

export interface AwardResult {
  id: string;
  title: string;
  desc: string;
  winnerIds: number[];
  statValue: number;
}

export interface MatchPreset {
  id: 'quick' | 'party' | 'classic';
  label: string;
  maxRounds: number;
  targetGoblets: number;
  desc: string;
}

export interface ChoiceOption {
  id: string;
  label: string;
  sublabel?: string;
  disabled?: boolean;
  accent?: string;
}

export interface ActivePrompt {
  kind: 'chest' | 'reaper' | 'target';
  title: string;
  subtitle: string;
  options: ChoiceOption[];
  itemId?: ItemId;
}

export interface GameSnapshot {
  phase: GamePhase;
  boardInitialized: boolean;
  matchMode: 'board' | 'mini' | 'practice';
  mapName: import('./boardMaps').BoardMapId;
  minigameLimit: number;
  loading: { completed: number; total: number; label: string; loadedBytes: number; totalBytes: number; error: string } | null;
  menuView: MainMenuView;
  modelPreviewActive: boolean;
  turnStep: BoardTurnStep;
  presetId: MatchPreset['id'];
  round: number;
  maxRounds: number;
  targetGoblets: number;
  activePlayerId: number;
  humanPlayerId: number;
  usedItemThisTurn: boolean;
  itemSelection: { itemId: ItemId; targetId: number | null } | null;
  stepBonus: number;
  lastDiceValue: number;
  remainingSteps: number;
  chestNodeId: number;
  weaponCacheNodeId: number;
  weaponCacheRespawnTurns: number;
  mineKeys: number;
  bloodTideTurns: number;
  wormTurns: number;
  overviewCamera: boolean;
  minigameId: MinigameId | null;
  minigameTimeLeft: number;
  minigameDuration: number;
  minigamePrepared: boolean;
  minigameReadyIds: number[];
  minigameScores: Array<{ id: number; score: number; alive: boolean }>;
  minigameAliveCount: number;
  minigameScore: number;
  minigameStandings: MinigameStanding[];
  awards: AwardResult[];
  winnerId: number | null;
  totalTurnsTaken: number;
  minigamesCompleted: number;
  players: Array<{
    id: number;
    name: string;
    isHuman: boolean;
    hp: number;
    keys: number;
    goblets: number;
    nodeId: number;
    isSideSlot: boolean;
    hasCactus: boolean;
    nukeTurns: number;
    itemCount: number;
    items: ItemId[];
  }>;
}
