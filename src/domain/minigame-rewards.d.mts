import type { Telemetry } from './board-rewards.mjs';
import type { MinigameRank, MinigameResult } from './minigame-ranking.mjs';

export const MINIGAME_ITEM_MIN_RANK: Readonly<Record<string, number>>;
interface Recipient { keys: number; goblets?: number; items: string[]; telemetry?: Telemetry }
export interface MinigameSettlement extends MinigameResult {
  rewards: Array<MinigameRank & { keysAwarded: number; itemAwarded: string | null }>;
}
export function createMinigameSettlement(
  participants: readonly number[], scoring: 'score' | 'survival', random: () => number,
  tieBreak?: 'finish_then_board',
): (standings: readonly MinigameRank[], getPlayer: (id: number) => Recipient | undefined) => MinigameSettlement | null;
