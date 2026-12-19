/** Four-field transport: primary is a pulse, not the local held state. */
export interface WireIntent { readonly moveX: number; readonly moveZ: number; readonly primary: boolean; readonly secondary: boolean }
export interface SimulationIntent extends WireIntent {
  readonly aimX?: number;
  readonly aimZ?: number;
  readonly primaryPressed: boolean;
  readonly primaryReleased: boolean;
  readonly secondaryPressed: boolean;
  readonly secondaryReleased: boolean;
}
type InputMap = ReadonlyMap<number, SimulationIntent>;
export interface SimulationPlayer {
  id: number; ai: boolean; score?: number;
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  alive: boolean; eliminatedAt: number; grounded: boolean; lastGroundedTick: number;
  jumpsUsed: number; jumpSerial: number; primaryHeld: boolean;
}
export type SimulationStanding = import('./minigame-ranking.mjs').MinigameRank;
export function finishMinigame(state: MinigameSimulation, scoring: 'survival' | 'score'): boolean;
export interface MinigameSimulation {
  practice?: boolean;
  clock?: { start: number; end: number };
  id: string; durationSec: number; tick: number; elapsed: number; ended: boolean;
  standings: SimulationStanding[]; players: SimulationPlayer[];
}
export const MINIGAME_STEP: number;
export const LOCAL_MAX_STEPS: number;
export const SERVER_MAX_STEPS: number;
export interface SimulationContext {
  practice?: boolean;
  id: string;
  players: Array<{ id: number; ai?: boolean }>;
  durationSec: number;
  seed: number;
}
export interface SimulationRules {
  createMinigame(context: SimulationContext & { random: () => number }): MinigameSimulation;
  stepMinigame(state: MinigameSimulation, inputs: InputMap, random: () => number, jumpPresses?: ReadonlySet<number>): boolean;
}
export function createFixedClock(maxSteps: number): (seconds: number, step: () => boolean) => number;
export function createMinigameRuntime(context: SimulationContext, rules: SimulationRules, maxSteps?: number): {
  readonly state: MinigameSimulation;
  advance(seconds: number, intents: ReadonlyMap<number, WireIntent> | (() => InputMap), presses?: ReadonlySet<number>): number;
  stop(): void;
};
export function seededRandom(seed: number): () => number;
export function validIntent(value: unknown): value is WireIntent;
