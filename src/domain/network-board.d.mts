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
  version: 1;
  mode: 'movement_trial';
  map: string;
  phase: 'await_roll' | 'branch_choice' | 'moving' | 'landing_pending';
  turnSessionId: string;
  order: string[];
  players: Record<string, { nodeId: number; keys: number }>;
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
