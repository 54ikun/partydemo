import astral from '../domain/maps/astral.json';
import { CANNON_KEY_COST, spaceAmount } from '../domain/board-rules.mjs';
import type { BoardNode, BoardNodeType } from './types';

export type BoardMapId = keyof typeof BOARD_MAPS;

export const BOARD_MAPS = {
  astral: {
    name: '四季星岛',
    description: '穿越四季浮岛与云间天桥，收集宝石钥匙，争夺圣杯。',
    asset: 'astral',
  },
} as const;

export const sourceMaps = { astral };
const nodeTypes: BoardNodeType[] = [
  'path', 'start', 'heal', 'heal', 'key', 'key', 'skull', 'item', 'event', 'reaper', 'key', 'graveyard',
  'warp', 'spring', 'fortune', 'home', 'exit', 'entry', 'prize', 'ice',
];

export function boardAssetUrl(map: BoardMapId, extension: 'glb' | 'webp'): string {
  return `${import.meta.env.BASE_URL}assets/maps/${BOARD_MAPS[map].asset}.${extension}`;
}

export function getMapNodeCount(map: BoardMapId): number {
  return sourceMaps[map].nodes.length;
}

export function createBoardMap(map: BoardMapId) {
  const source = sourceMaps[map];
  const nodes = source.nodes.map((origin, id): BoardNode => {
    const [x, y, z] = origin.position;
    const type = nodeTypes[origin.kind];
    const rewardSpace = type === 'key' || type === 'heal' || type === 'reaper';
    return {
      id, x, y: y + .055, z, type,
      name: origin.name,
      amount: 'amount' in origin ? origin.amount ?? spaceAmount(origin.kind) : spaceAmount(origin.kind),
      isWaterZone: false,
      canSpawnChest: origin.zone !== 'Dock' && (rewardSpace || type === 'skull') && origin.edges.filter(([, transition]) => transition !== 2).length === 1,
      canSpawnWeaponCache: origin.zone !== 'Dock' && rewardSpace,
      edges: origin.edges.map(([to, transition]) => transition === 2
        ? { to, moveType: 'cannon', keyCost: CANNON_KEY_COST }
        : { to, moveType: 'walk' }),
    };
  });
  return { nodes };
}
