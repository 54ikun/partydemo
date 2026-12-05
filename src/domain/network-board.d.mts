export interface BoardMapData {
  nodes: Array<{ kind: number; edges: number[][]; [key: string]: unknown }>;
  [key: string]: unknown;
}
export interface BoardTrialPlayer {
  sessionId: string;
  slot: number;
  bot?: boolean;
  name?: string;
}
export interface BoardBranchOption { to: number; moveType: 'walk' | 'cannon'; keyCost: number }
export interface BoardTrialState {
  version: 1 | 2;
  mode: 'movement_trial' | 'board_turns';
  window?: { id: string; deadline: number; choices: Array<string | BoardBranchOption>; keyCosts?: Record<string, number> } | null;
  round?: number;
  completedTurns?: number;
  chestNodeId?: number;
  limits?: string;
  c3?: boolean;
  c4?: boolean;
  roster?: Record<string, { sessionId: string; uid: string; slot: number; name: string; bot: boolean; difficulty: number; look: import('./lobby-rules.mjs').PartyLook; ready: boolean; online: boolean; hp: number; keys: number; goblets: number; nodeId: number }>;
  matchRules?: { rounds: number; trophies: number };
  c2?: boolean; usedItemThisTurn?: boolean; bloodTideTurns?: number; wormTurns?: number;
  weaponCacheNodeId?: number; weaponCacheRespawnTurns?: number;
  droppedKeys?: Array<{ ownerId: string; nodeId: number; amount: number }>;
  lastItem?: { item: string; playerId: string; targetId: string | null; serial: number; events: Array<{ playerId: string; amount: number }> };
  map: string;
  phase: 'await_roll' | 'branch_choice' | 'moving' | 'landing_pending' | 'chest_choice' | 'cannon_choice' | 'reaper_choice' | 'blocked' | 'round_pending' | 'finished';
  turnSessionId: string;
  order: string[];
  players: Record<string, { nodeId: number; keys: number; hp?: number; maxHp?: number; goblets?: number; hasCactus?: boolean; items?: string[]; nukeTurns?: number; isSideSlot?: boolean; telemetry?: import('./board-rewards.mjs').Telemetry }>;
  diceValue: number;
  remainingSteps: number;
  branchOptions: BoardBranchOption[];
  revision: number;
  notice: string;
  nextStepAt: number;
  trace: number[];
}
export type NetworkBoardState = BoardTrialState;
export interface BoardTrialDependencies {
  mapData: BoardMapData;
  random?: () => number;
  minDice?: number;
  maxDice?: number;
  now?: () => number;
}
export function createBoardTrial(options: BoardTrialDependencies & {
  map: string;
  players: BoardTrialPlayer[];
}): BoardTrialState;
export function applyBoardCommand(state: BoardTrialState, id: string, type: string, payload: unknown,
  dependencies: BoardTrialDependencies): { ok: boolean; error?: string };
export function advanceBoard(state: BoardTrialState, dependencies: Omit<BoardTrialDependencies, 'random'>): boolean;
