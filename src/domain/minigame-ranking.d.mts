export interface MinigameRankEntry { playerId:number; eliminatedAt:number; score?:number }
export interface MinigameRank { playerId:number; rank:number; survivedSec:number; eliminated:boolean; score?:number }
export function rankMinigame(entries:readonly MinigameRankEntry[], scoring:'survival'|'score', elapsed:number):MinigameRank[];
