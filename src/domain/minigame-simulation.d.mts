export interface SimulationIntent { moveX: number; moveZ: number; primary: boolean; secondary: boolean }
export interface SimulationPlayer { id: number; ai: boolean; x: number; y: number; z: number; vx: number; vy: number; vz: number; alive: boolean; eliminatedAt: number; grounded: boolean; lastGroundedTick: number; jumpsUsed: number; jumpSerial: number; primaryHeld: boolean; aiTimer: number; aiTargetX: number; aiTargetZ: number }
export interface SimulationBlock { gx: number; gz: number; x: number; z: number; state: 'solid' | 'shaking' | 'fallen'; timer: number }
export interface SimulationStanding { playerId: number; rank: number; survivedSec: number; eliminated: boolean }
export interface MinigameSimulation { id: string; durationSec: number; tick: number; elapsed: number; ended: boolean; standings: SimulationStanding[]; serial: number; waveTimer: number; players: SimulationPlayer[]; balls: Array<{ id: number; x: number; y: number; z: number; vx: number; vz: number; life: number }>; blocks: SimulationBlock[] }
export const MINIGAME_STEP: number;
export const MINIGAME_IDS: string[];
export function seededRandom(seed: number): () => number;
export function validIntent(value: unknown): value is SimulationIntent;
export function createMinigame(options: { id: string; players: Array<{ id: number; ai?: boolean }>; durationSec?: number }): MinigameSimulation;
export function stepMinigame(state: MinigameSimulation, inputs?: ReadonlyMap<number, SimulationIntent>, random?: () => number, jumpPresses?: ReadonlySet<number>): boolean;
