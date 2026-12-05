import type { MinigameSimulation, SimulationStanding } from './minigame-simulation.mjs';
export interface NetworkMinigame {
  generation: string;
  phase: 'loading' | 'intro' | 'playing' | 'result';
  deadline: number;
  seed: number;
  ready: Record<string, boolean>;
  ids: string[];
  simulation: MinigameSimulation;
  rewards: Array<SimulationStanding & { keysAwarded: number; itemAwarded: string | null }>;
}
