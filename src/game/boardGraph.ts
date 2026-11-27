import type { BoardNode } from './types';

/**
 * 24-node Sunshine Pirate Paradise directed board graph.
 * Layout sits neatly inside x ∈ [-12, 12], z ∈ [-9.5, 9.5] with gentle elevation
 * across 4 themed micro-islands connected by wooden bridges and a pirate cannon shortcut.
 */
export function createPirateBoardNodes(): BoardNode[] {
  return [
    // ── 南侧主码头岛 (y = 0.45) ──
    {
      id: 0, x: -7.5, y: 0.45, z: 6.2, type: 'start', island: 'main',
      canSpawnChest: false, canSpawnWeaponCache: false,
      edges: [{ to: 1, moveType: 'walk' }],
    },
    {
      id: 1, x: -4.2, y: 0.45, z: 6.6, type: 'key', island: 'main',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 2, moveType: 'walk' }],
    },
    {
      id: 2, x: -0.9, y: 0.45, z: 6.4, type: 'item', island: 'main',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [
        { to: 3, moveType: 'walk', label: '海滨大路（向右）' },
        { to: 18, moveType: 'bridge', label: '浅滩近道（向北）' },
      ],
    },
    {
      id: 3, x: 2.5, y: 0.45, z: 6.6, type: 'reaper', island: 'main',
      pairedReaperId: 4, canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 4, moveType: 'walk' }],
    },
    {
      id: 4, x: 5.8, y: 0.45, z: 6.1, type: 'reaper', island: 'main',
      pairedReaperId: 3, canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 5, moveType: 'walk' }],
    },
    {
      id: 5, x: 8.6, y: 0.45, z: 4.3, type: 'skull', island: 'main',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [
        { to: 6, moveType: 'bridge', label: '东岛栈桥' },
        { to: 13, moveType: 'cannon', keyCost: 10, label: '海盗大炮捷径 (-10钥匙)' },
      ],
    },

    // ── 东侧椰林高台岛 (y = 0.72) ──
    {
      id: 6, x: 10.2, y: 0.72, z: 1.2, type: 'key', island: 'east',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 7, moveType: 'walk' }],
    },
    {
      id: 7, x: 10.0, y: 0.72, z: -2.2, type: 'heal', island: 'east',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 8, moveType: 'walk' }],
    },
    {
      id: 8, x: 8.2, y: 0.72, z: -5.4, type: 'item', island: 'east',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 9, moveType: 'bridge' }],
    },

    // ── 北侧海盗堡垒岛 (y = 0.85) ──
    {
      id: 9, x: 4.8, y: 0.85, z: -7.2, type: 'event', island: 'north',
      canSpawnChest: false, canSpawnWeaponCache: true,
      edges: [{ to: 10, moveType: 'walk' }],
    },
    {
      id: 10, x: 1.4, y: 0.85, z: -7.5, type: 'key', island: 'north',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 11, moveType: 'walk' }],
    },
    {
      id: 11, x: -2.1, y: 0.85, z: -7.3, type: 'skull', island: 'north',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 12, moveType: 'walk' }],
    },
    {
      id: 12, x: -5.6, y: 0.85, z: -6.7, type: 'item', island: 'north',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 13, moveType: 'walk' }],
    },
    {
      id: 13, x: -8.6, y: 0.85, z: -4.6, type: 'key', island: 'north',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 14, moveType: 'bridge' }],
    },

    // ── 西侧海岸回廊 (y = 0.52) ──
    {
      id: 14, x: -10.2, y: 0.52, z: -1.4, type: 'heal', island: 'main',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 15, moveType: 'walk' }],
    },
    {
      id: 15, x: -10.0, y: 0.52, z: 2.0, type: 'reaper', island: 'main',
      pairedReaperId: 16, canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 16, moveType: 'walk' }],
    },
    {
      id: 16, x: -9.3, y: 0.45, z: 4.9, type: 'reaper', island: 'main',
      pairedReaperId: 15, canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 0, moveType: 'walk' }],
    },

    // ── 墓地复活节点（与北岸接通，用于复活） ──
    {
      id: 17, x: -5.4, y: 0.45, z: 2.5, type: 'graveyard', island: 'main',
      canSpawnChest: false, canSpawnWeaponCache: false,
      edges: [{ to: 0, moveType: 'walk' }],
    },

    // ── 中央浅滩礁石捷径 (涨潮事件高危区, y = 0.24) ──
    {
      id: 18, x: -1.4, y: 0.24, z: 2.7, type: 'key', island: 'lagoon',
      isWaterZone: true, canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 19, moveType: 'walk' }],
    },
    {
      id: 19, x: 1.7, y: 0.24, z: 0.4, type: 'event', island: 'lagoon',
      isWaterZone: true, canSpawnChest: false, canSpawnWeaponCache: true,
      edges: [
        { to: 20, moveType: 'walk', label: '继续穿海（向北）' },
        { to: 22, moveType: 'bridge', label: '转向东岛（向右）' },
      ],
    },
    {
      id: 20, x: 0.2, y: 0.24, z: -2.8, type: 'item', island: 'lagoon',
      isWaterZone: true, canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 21, moveType: 'bridge' }],
    },
    {
      id: 21, x: -2.6, y: 0.65, z: -4.8, type: 'key', island: 'north',
      canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 12, moveType: 'walk' }],
    },
    {
      id: 22, x: 5.2, y: 0.24, z: -0.6, type: 'skull', island: 'lagoon',
      isWaterZone: true, canSpawnChest: true, canSpawnWeaponCache: true,
      edges: [{ to: 7, moveType: 'bridge' }],
    },
    {
      id: 23, x: 4.5, y: 0.72, z: -3.5, type: 'graveyard', island: 'north',
      canSpawnChest: false, canSpawnWeaponCache: false,
      edges: [{ to: 10, moveType: 'walk' }],
    },
  ];
}

export class BoardGraph {
  public readonly nodes: BoardNode[];
  private readonly byId = new Map<number, BoardNode>();

  constructor(nodes: BoardNode[] = createPirateBoardNodes()) {
    this.nodes = nodes;
    for (const n of nodes) {
      this.byId.set(n.id, n);
    }
  }

  public getNode(id: number): BoardNode {
    const node = this.byId.get(id);
    if (!node) throw new Error(`Unknown board node ${id}`);
    return node;
  }

  /**
   * Shortest directed path from startId to goalId (ignoring paid cannon shortcuts unless affordable).
   * Returns node id array starting with startId and ending with goalId.
   */
  public shortestPath(startId: number, goalId: number, availableKeys = 0): number[] {
    if (startId === goalId) return [startId];
    const visited = new Set<number>([startId]);
    const parent = new Map<number, number>();
    const queue: number[] = [startId];

    while (queue.length > 0) {
      const curr = queue.shift()!;
      const node = this.getNode(curr);
      for (const edge of node.edges) {
        if (edge.keyCost && edge.keyCost > availableKeys) continue;
        if (visited.has(edge.to)) continue;
        visited.add(edge.to);
        parent.set(edge.to, curr);
        if (edge.to === goalId) {
          const path: number[] = [goalId];
          let p: number | undefined = curr;
          while (p !== undefined) {
            path.push(p);
            p = parent.get(p);
          }
          return path.reverse();
        }
        queue.push(edge.to);
      }
    }
    return [startId];
  }

  public shortestDistance(startId: number, goalId: number, availableKeys = 0): number {
    const p = this.shortestPath(startId, goalId, availableKeys);
    return p.length > 1 ? p.length - 1 : 99;
  }

  /** Choose graveyard node furthest from the current treasure chest. */
  public pickRespawnNode(chestNodeId: number): number {
    const graveyards = this.nodes.filter((n) => n.type === 'graveyard' || n.type === 'start');
    let bestId = 0;
    let bestDist = -1;
    for (const g of graveyards) {
      const d = this.shortestDistance(g.id, chestNodeId, 0);
      if (d > bestDist) {
        bestDist = d;
        bestId = g.id;
      }
    }
    return bestId;
  }

  public pickRandomChestNode(excludeIds: number[]): number {
    const candidates = this.nodes.filter((n) => n.canSpawnChest && !excludeIds.includes(n.id));
    if (candidates.length === 0) return 10;
    return candidates[Math.floor(Math.random() * candidates.length)].id;
  }

  public pickRandomWeaponCacheNode(excludeIds: number[]): number {
    const candidates = this.nodes.filter((n) => n.canSpawnWeaponCache && !excludeIds.includes(n.id));
    if (candidates.length === 0) return 8;
    return candidates[Math.floor(Math.random() * candidates.length)].id;
  }
}
