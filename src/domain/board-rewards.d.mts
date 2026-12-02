export const LANDING_RULES: Readonly<{
  smallReward: 3;
  largeReward: 10;
  minTrapDamage: 7;
  minMapEventDamage: 5;
  bloodTideRounds: 2;
  wormRounds: 1;
}>;
export function healedHp(hp:number, maxHp:number, amount:number):number;
export function minigameKeys(rank:number):number;
export function pickStatLeaders<T extends { id:number }>(players:readonly T[], getter:(player:T)=>number):{ winners:number[]; val:number };
export function rankPlayers<T extends { goblets:number; keys:number }>(players:readonly T[]):T[];
export function findGobletWinner<T extends { goblets:number }>(players:readonly T[], targetGoblets:number):T | undefined;
