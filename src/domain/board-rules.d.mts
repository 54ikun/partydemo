export const CANNON_KEY_COST: number;
export function spaceAmount(kind: number): number;
export function eventDamage(min: number, random?: () => number): number;
export function remainingAfterEdge(remaining: number, cannon: boolean, path: boolean): number;
export function boardDistance(nodes: Array<{kind: number; edges: number[][]}>, from: number, to: number, keys?: number): number;
export function pickChest(nodes: Array<{kind: number; edges: number[][]}>, occupied: number[], previous?: number, random?: () => number): number;
export function pickRespawn(nodes: Array<{kind: number; edges: number[][]}>, chest: number): number;
