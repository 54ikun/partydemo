import { LANDING_RULES } from './board-rewards.mjs';

export const CANNON_KEY_COST = 10;

export function spawnForSlot(nodes, slot) {
  const seat = nodes.findIndex(n => n.kind === 1 && n.slot === slot);
  return seat >= 0 ? seat : nodes.findIndex(n => n.kind === 1);
}

export function spaceAmount(kind) {
  return kind === 2 || kind === 4 ? LANDING_RULES.smallReward : LANDING_RULES.largeReward;
}
export function eventDamage(min, random = Math.random) {
  return min + Math.floor(random() * 2);
}
export function remainingAfterEdge(remaining, cannon, path) {
  return remaining - Number(!cannon && !path);
}
export function boardDistance(nodes, from, to, keys = 0) {
  const queue = [[from, 0]], seen = new Set([from]);
  for (const [id, distance] of queue) {
    if (id === to) return distance;
    for (const [next, transition] of nodes[id].edges) {
      if (transition === 2 && keys < CANNON_KEY_COST || seen.has(next)) continue;
      seen.add(next); queue.push([next, distance + 1]);
    }
  }
  return 99;
}
export function pickChest(nodes, occupied, previous = -1, random = Math.random) {
  const candidates = nodes.map((node, id) => ({ node, id }))
    .filter(({ node, id }) => ([2,3,4,5,6,8,9,10].includes(node.kind) || node.kind === 1 && node.slot === undefined) && node.zone !== 'Dock' && id !== previous && node.edges.filter(([, t]) => t !== 2).length === 1)
    .map(({ id }) => ({ id, distance: Math.min(...occupied.map(from => boardDistance(nodes, from, id, CANNON_KEY_COST))) }))
    .sort((a, b) => b.distance - a.distance).slice(0, 15);
  if (!candidates.length) throw new Error('地图缺少合法宝箱位置');
  return candidates[Math.floor(random() * candidates.length)].id;
}
export function pickRespawn(nodes, chest) {
  let best = nodes.findIndex(node => node.kind === 1), distance = -1;
  nodes.forEach((node, id) => {
    if (node.kind !== 11) return;
    const next = boardDistance(nodes, id, chest);
    if (next > distance) { distance = next; best = id; }
  });
  return best;
}
