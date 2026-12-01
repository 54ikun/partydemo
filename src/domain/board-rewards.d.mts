export const LANDING_RULES: Readonly<{ keys:8; healing:12; skullDamage:8; bloodTideRounds:2 }>;
export function healedHp(hp:number, maxHp:number, amount:number):number;
export function minigameKeys(rank:number):number;
export function pickStatLeaders<T extends { id:number }>(players:readonly T[], getter:(player:T)=>number):{ winners:number[]; val:number };
export function rankPlayers<T extends { goblets:number; keys:number }>(players:readonly T[]):T[];
export function findGobletWinner<T extends { goblets:number }>(players:readonly T[], targetGoblets:number):T | undefined;
