export const LANDING_RULES: Readonly<{
  smallReward: 3;
  largeReward: 10;
  minTrapDamage: 7;
  minMapEventDamage: 5;
  bloodTideRounds: 2;
  wormRounds: 1;
}>;
export interface Telemetry { keysGained: number; keysLost: number; damageDealt: number; damageReceived: number; minigamesWon: number; minigamesLost: number; stepsWalked?: number; itemsUsed?: number }
export function telemetry(player: { telemetry?: Telemetry }): Telemetry;
export function changeKeys(player: { keys: number; telemetry?: Telemetry }, amount: number): void;
export function settleMatch<T extends { id: number | string; goblets: number; keys: number; telemetry?: Telemetry }>(players: T[], mode?: string): { awards: { id: string; title: string; desc: string; winnerIds: T['id'][]; statValue: number }[]; ranked: T[] };
export function healedHp(hp:number, maxHp:number, amount:number):number;
export function minigameKeys(rank:number, playerCount:number):number;
export function pickStatLeaders<T extends { id:number }>(players:readonly T[], getter:(player:T)=>number):{ winners:number[]; val:number };
export function rankPlayers<T extends { goblets:number; keys:number }>(players:readonly T[]):T[];
export function findGobletWinner<T extends { goblets:number }>(players:readonly T[], targetGoblets:number):T | undefined;
