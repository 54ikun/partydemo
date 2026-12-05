import type { BoardMapData, BoardTrialDependencies, BoardTrialPlayer, BoardTrialState } from './network-board.mjs';
export interface TurnPlayer { telemetry?: import('./board-rewards.mjs').Telemetry; nodeId: number; keys: number; hp: number; maxHp: number; goblets: number; hasCactus: boolean; items: string[]; nukeTurns: number; isSideSlot: boolean }
export interface TurnEvent { type: string; playerId?: string; edge?: { to: number; moveType: 'walk' | 'cannon'; keyCost: number }; nodeId?: number; kind?: number; roundEnded?: boolean; amount?: number; result?: { damage: number; lethal: boolean; blocked: boolean; droppedKeys: number } }
export interface TurnState extends Omit<BoardTrialState, 'phase' | 'players'> {
  phase: BoardTrialState['phase'] | 'arrival_pending' | 'extension_pending' | 'round_pending';
  players: Record<string, TurnPlayer>;
  round: number; completedTurns: number; chestNodeId: number; chestKeyCost: number;
  operationMs: number; generation: number; windowSerial: number; stage: string;
  reaperClaims: Record<number, { ownerId: string; mode: 'keys' | 'hp' }>;
  droppedKeys: Array<{ ownerId: string; nodeId: number; amount: number }>;
  c2: boolean; usedItemThisTurn: boolean; bloodTideTurns: number; wormTurns: number;
  weaponCacheNodeId: number; weaponCacheRespawnTurns: number; cacheRespawnRounds: number;
  local?: boolean; events?: TurnEvent[];
}
export const C1_LIMITS: string;
export function createBoardTurns(options: BoardTrialDependencies & { map: string; players: BoardTrialPlayer[]; generation: number; maxHp?: number; startKeys?: number; chestKeyCost?: number; operationMs?: number; local?: boolean; c2?: boolean; weaponCacheRespawnTurns?: number }): TurnState;
export function applyTurnsCommand(state: TurnState, id: string, type: string, payload: unknown, deps: BoardTrialDependencies): { ok: boolean; error?: string };
export function advanceTurns(state: TurnState, deps: BoardTrialDependencies & { isOnline?: (id: string) => boolean }): boolean;
export function beginLocalTurn(state: TurnState, options: { order: string[]; playerId: string; round: number }, time: number): void;
export function endLocalExtension(state: TurnState, time: number): void;
export function continueLocalTurns(state: TurnState, time: number): void;
export function continueNetworkRound(state: TurnState, time: number): void;
export function resumeTurns(state: TurnState, id: string, time: number): void;
