import type { TurnState } from './board-turns.mjs';
import type { BoardMapData, BoardTrialDependencies } from './network-board.mjs';
export const ITEM_RULES: Record<string, { target: boolean; damage?: number; heal?: number; roll: boolean }>;
export const NORMAL_ITEMS: string[];
export const SUPER_ITEMS: string[];
export interface ItemResult { item: string; playerId: string; targetId: string | null; canRoll: boolean; route: number[]; events: ReturnType<typeof hurtPlayer>[]; from: number; to: number; gained: number }
export function normalizeSlots(state: TurnState): void;
export function collectNearby(state: TurnState, mapData: BoardMapData, arrivingId?: string): void;
export function cacheNode(nodes: BoardMapData['nodes'], chest: number, random: () => number): number;
export function grantItem(player: { items: string[] }, superItem: boolean, random: () => number): string;
export function collectAt(state: TurnState, id: string, nodeId: number, random: () => number): string | undefined;
export function hurtPlayer(state: TurnState, id: string, amount: number, drop: boolean, mapData: BoardMapData): { playerId: string; amount: number; nodeId: number; result: { hp: number; hasCactus: boolean; blocked: boolean; damage: number; droppedKeys: number; lethal: boolean } };
export function rocketRoute(nodes: BoardMapData['nodes'], start: number, goal: number, keys: number): number[];
export function validateItem(state: TurnState, id: string, item: string, targetId: string | null): string;
export function useItem(state: TurnState, id: string, item: string, targetId: string | null, deps: BoardTrialDependencies & { random: () => number }): ItemResult;
export function preTurn(state: TurnState, id: string, deps: BoardTrialDependencies & { random: () => number }): ReturnType<typeof hurtPlayer>[];
export function landExtension(state: TurnState, id: string, deps: BoardTrialDependencies & { random: () => number }): { item?: string; events: ReturnType<typeof hurtPlayer>[] };
export function roundExtensions(state: TurnState, deps: BoardTrialDependencies & { random: () => number }): void;
