import { createBoardMap, sourceMaps, type BoardMapId } from './boardMaps';
import type { BoardNode } from './types';
import { pickChest, pickRespawn } from '../domain/board-rules.mjs';

export class BoardGraph {
  public readonly nodes: BoardNode[];
  public readonly startNode: BoardNode;
  private readonly byId = new Map<number, BoardNode>();

  constructor(public readonly map: BoardMapId = 'astral') {
    const { nodes } = createBoardMap(map);
    this.startNode = nodes.find((node) => node.type === 'start')!;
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

  public startForSlot(slot: number): number {
    const id = sourceMaps[this.map].nodes.findIndex(n => n.kind === 1 && 'slot' in n && n.slot === slot);
    return id < 0 ? this.startNode.id : id;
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
    if (startId === goalId) return 0;
    const p = this.shortestPath(startId, goalId, availableKeys);
    return p.length > 1 ? p.length - 1 : 99;
  }

  /** Choose graveyard node furthest from the current treasure chest. */
  public pickRespawnNode(chestNodeId: number): number {
    return pickRespawn(sourceMaps[this.map].nodes, chestNodeId);
  }

  public pickChestNode(playerNodes: number[], previousId = -1): number {
    return pickChest(sourceMaps[this.map].nodes, [...new Set(playerNodes)], previousId);
  }

  public pickRandomWeaponCacheNode(excludeIds: number[]): number {
    const candidates = this.nodes.filter((n) => n.canSpawnWeaponCache && !excludeIds.includes(n.id));
    if (candidates.length === 0) return -1;
    return candidates[Math.floor(Math.random() * candidates.length)].id;
  }
}
