type Scoring = 'survival' | 'score';
export interface MinigameRankEntry { playerId: number; eliminatedAt: number; score?: number; jumps?: number }
export interface MinigameRank { playerId: number; rank: number; survivedSec: number; eliminated: boolean; score?: number; jumps?: number; finishTick?: number | null }
export interface MinigameResult {
  standings: MinigameRank[];
  stats: Array<{ playerId: number; jumps: number; won: boolean; lost: boolean }>;
  order: number[];
}
export function assertParticipants(expected: readonly number[], actual?: readonly number[], practice?: boolean): void;
export function rankMinigame(entries: readonly MinigameRankEntry[], scoring: Scoring, elapsed: number, participants?: readonly number[], practice?: boolean): MinigameRank[];
export function minigameResult(standings: readonly MinigameRank[], participants: readonly number[], scoring: Scoring,
  breakTie?: (a: MinigameRank, b: MinigameRank) => number): MinigameResult;
