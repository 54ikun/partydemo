export interface Disc {
  offset: number;
  speed: number;
  finish: boolean;
}
export const arc: number;
export const gapEnd: number;
export const gapStart: number;
export const redStart: number;
export function levelsFor(seconds: number): number;
export function turn(disc: Disc, tick: number): number;
export function surface(disc: Disc, angle: number, tick: number): string;
