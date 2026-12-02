import pirate from '../domain/maps/pirate.json';
import ruins from '../domain/maps/rusty-ruins.json';
import { LANDING_RULES } from '../domain/board-rewards.mjs';
import type { BoardNode, BoardNodeType } from './types';

export type BoardMapId = 'pirate' | 'wreck';

export const BOARD_MAPS = {
  pirate: {
    name: '海盗天堂',
    description: '横穿海湾，搭乘大炮，避开吊机、炸药和血潮。',
    asset: 'pirate',
  },
  wreck: {
    name: '锈蚀废墟',
    description: '穿过油池、残骸和废城，在捕兽夹、长矛和沙虫之间争夺圣杯。',
    asset: 'rusty-ruins',
  },
} as const;

const sourceMaps = { pirate, wreck: ruins };
const nodeTypes: BoardNodeType[] = [
  'path', 'start', 'heal', 'heal', 'key', 'key', 'skull', 'item', 'event', 'reaper', 'key', 'graveyard',
];

export function boardAssetUrl(map: BoardMapId, extension: 'glb' | 'webp'): string {
  return `${import.meta.env.BASE_URL}assets/maps/${BOARD_MAPS[map].asset}.${extension}`;
}

export function getMapNodeCount(map: BoardMapId): number {
  return sourceMaps[map].nodes.length;
}

export function createBoardMap(map: BoardMapId) {
  const source = sourceMaps[map];
  const flood = 'flood' in source ? source.flood : null;
  const nodes = source.nodes.map((origin, id): BoardNode => {
    const [x, y, z] = origin.position;
    const type = nodeTypes[origin.kind];
    const rewardSpace = type === 'key' || type === 'item' || type === 'heal' || type === 'reaper';
    return {
      id, x, y, z, type,
      name: origin.name,
      event: origin.event,
      eventObject: origin.eventObject,
      amount: origin.kind === 2 || origin.kind === 4 ? LANDING_RULES.smallReward : LANDING_RULES.largeReward,
      isWaterZone: map === 'pirate' && y < -0.3,
      canSpawnChest: type !== 'path' && type !== 'graveyard' && origin.edges.filter(([, transition]) => transition !== 2).length === 1,
      canSpawnWeaponCache: rewardSpace,
      edges: origin.edges.map(([to, transition]) => transition === 2
        ? { to, moveType: 'cannon', keyCost: 10 }
        : { to, moveType: 'walk' }),
    };
  });
  return { nodes, flood };
}
