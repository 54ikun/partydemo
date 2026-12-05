import { resolveDamage } from './board-combat.mjs';
import { healedHp, LANDING_RULES, telemetry, changeKeys } from './board-rewards.mjs';
import { CANNON_KEY_COST, eventDamage, pickRespawn } from './board-rules.mjs';

export const ITEM_RULES = Object.freeze({
  boxing_glove: { target: true, damage: 30, roll: true },
  health_kit: { target: false, heal: 20, roll: true },
  wrecking_ball: { target: true, damage: 12, roll: true },
  rocket_skewer: { target: false, roll: true },
  swap_portal: { target: true, roll: false },
  cactus_disguise: { target: false, roll: true },
  giga_laser: { target: true, damage: 30, roll: true },
  nuke_barrel: { target: true, roll: true },
});
export const NORMAL_ITEMS = ['boxing_glove', 'health_kit', 'wrecking_ball', 'rocket_skewer', 'swap_portal', 'cactus_disguise'];
export const SUPER_ITEMS = ['giga_laser', 'nuke_barrel'];
function pick(values, random) {
  const value = random();
  if (!Number.isFinite(value) || value < 0 || value >= 1) throw new Error('无效随机数');
  return values[Math.floor(value * values.length)];
}
export function normalizeSlots(state) {
  const occupied = new Set();
  for (const id of [...state.order].sort((a, b) => Number(state.players[a].isSideSlot) - Number(state.players[b].isSideSlot))) {
    const player = state.players[id];
    player.isSideSlot = occupied.has(player.nodeId);
    occupied.add(player.nodeId);
  }
}
export function cacheNode(nodes, chest, random) {
  const ids = nodes.flatMap((n, id) => [2, 3, 4, 5, 7, 9, 10].includes(n.kind) && id !== chest ? [id] : []);
  return ids.length ? pick(ids, random) : -1;
}
export function grantItem(player, superItem, random) {
  const item = pick(superItem ? SUPER_ITEMS : NORMAL_ITEMS, random);
  player.items.push(item);
  return item;
}
export function collectAt(state, id, nodeId, random) {
  const player = state.players[id];
  state.droppedKeys = state.droppedKeys.filter(drop => {
    if (drop.nodeId !== nodeId || drop.ownerId === id) return true;
    changeKeys(player, drop.amount); return false;
  });
  if (state.weaponCacheNodeId === nodeId && state.weaponCacheRespawnTurns === 0) {
    const item = grantItem(player, true, random);
    state.weaponCacheNodeId = -1;
    state.weaponCacheRespawnTurns = state.cacheRespawnRounds;
    return item;
  }
}
export function hurtPlayer(state, id, amount, drop, mapData) {
  const player = state.players[id], nodeId = player.nodeId;
  const result = resolveDamage(player, amount, drop);
  player.hp = result.hp; player.hasCactus = result.hasCactus;
  telemetry(player).damageReceived += result.damage;
  if (result.droppedKeys) {
    changeKeys(player, -result.droppedKeys);
    state.droppedKeys.push({ ownerId: id, nodeId, amount: result.droppedKeys });
  }
  if (result.lethal) {
    player.hp = player.maxHp;
    player.nodeId = pickRespawn(mapData.nodes, state.chestNodeId);
    player.isSideSlot = state.order.some(otherId => otherId !== id && state.players[otherId].nodeId === player.nodeId && !state.players[otherId].isSideSlot);
  }
  return { playerId: id, amount, nodeId, result };
}
// 路线与单机原有 BFS 一致：有向边，只有可负担大炮边参与寻路；火箭不另扣大炮费。
export function rocketRoute(nodes, start, goal, keys) {
  const queue = [[start]], seen = new Set([start]);
  while (queue.length) {
    const path = queue.shift(), at = path.at(-1);
    if (at === goal) return path.slice(1, 1 + Math.min(8, Math.max(0, path.length - 2)));
    for (const [to, type] of nodes[at].edges) {
      if (seen.has(to) || type === 2 && keys < CANNON_KEY_COST) continue;
      seen.add(to); queue.push([...path, to]);
    }
  }
  return [];
}
export function validateItem(state, id, item, targetId) {
  if (typeof item !== 'string' || targetId !== null && typeof targetId !== 'string') return '非法道具或目标类型';
  const player = state.players[id], rule = Object.hasOwn(ITEM_RULES, item) ? ITEM_RULES[item] : null;
  if (!rule || !player || !player.items.includes(item)) return '道具不存在或库存不足';
  if (player.nukeTurns > 0 || state.usedItemThisTurn) return '本回合不能使用道具';
  if (rule.target ? !Object.hasOwn(state.players, targetId) || targetId === id : targetId !== null) return '非法目标';
  return '';
}
// 调用方先验证，整个事务在草稿上执行；事件只供表现，不能回调伤害结算。
export function useItem(state, id, item, targetId, { mapData, random }) {
  const error = validateItem(state, id, item, targetId);
  if (error) throw new Error(error);
  const player = state.players[id], target = state.players[targetId], rule = ITEM_RULES[item];
  const events = [], route = [];
  player.items.splice(player.items.indexOf(item), 1);
  telemetry(player).itemsUsed = (telemetry(player).itemsUsed ?? 0) + 1;
  state.usedItemThisTurn = true;
  if (item !== 'cactus_disguise') player.hasCactus = false;
  if (rule.heal) player.hp = healedHp(player.hp, player.maxHp, rule.heal);
  if (item === 'cactus_disguise') player.hasCactus = true;
  if (rule.damage) events.push(hurtPlayer(state, targetId, rule.damage, true, mapData));
  if (item === 'swap_portal' || item === 'nuke_barrel') {
    if (target.hasCactus) target.hasCactus = false;
    else if (item === 'swap_portal') {
      [player.nodeId, target.nodeId] = [target.nodeId, player.nodeId];
      [player.isSideSlot, target.isSideSlot] = [target.isSideSlot, player.isSideSlot];
    }
    else { target.nukeTurns = 2; events.push(hurtPlayer(state, targetId, 6, true, mapData)); }
  }
  if (item === 'rocket_skewer') {
    route.push(...rocketRoute(mapData.nodes, player.nodeId, state.chestNodeId, player.keys));
    for (const nodeId of route) {
      player.nodeId = nodeId;
      for (const otherId of state.order) {
        const other = state.players[otherId];
        if (otherId !== id && other.nodeId === nodeId && !other.isSideSlot) events.push(hurtPlayer(state, otherId, 15, true, mapData));
      }
      player.isSideSlot = state.order.some(otherId => otherId !== id && state.players[otherId].nodeId === nodeId && !state.players[otherId].isSideSlot);
      collectAt(state, id, nodeId, random);
    }
  }
  telemetry(player).damageDealt += events.reduce((sum, event) => sum + event.result.damage, 0);
  normalizeSlots(state);
  return { item, playerId: id, targetId, canRoll: rule.roll, events, route };
}
export function preTurn(state, id, { mapData, random }) {
  const player = state.players[id], events = [];
  let amount = 0;
  if (player.nukeTurns > 0) { amount += 6; player.nukeTurns--; }
  if (state.bloodTideTurns > 0 && mapData.nodes[player.nodeId].position?.[1] < -0.3) amount += eventDamage(LANDING_RULES.minMapEventDamage, random);
  if (amount) events.push(hurtPlayer(state, id, amount, true, mapData));
  if (state.wormTurns > 0) events.push(hurtPlayer(state, id, eventDamage(LANDING_RULES.minMapEventDamage, random), true, mapData));
  return events;
}
export function landExtension(state, id, { mapData, random }) {
  const node = mapData.nodes[state.players[id].nodeId], events = [];
  let item;
  if (node.kind === 7) item = grantItem(state.players[id], false, random);
  if (node.kind === 8) {
    if (node.event === 'PirateMapMainBoardEvent' && state.bloodTideTurns === 0) state.bloodTideTurns = LANDING_RULES.bloodTideRounds;
    else if (node.event === 'PostApoclypseMapEvent' && state.wormTurns === 0) {
      state.wormTurns = LANDING_RULES.wormRounds;
      events.push(hurtPlayer(state, id, eventDamage(LANDING_RULES.minMapEventDamage, random), true, mapData));
    }
  }
  return { item, events };
}
export function roundExtensions(state, { mapData, random }) {
  state.bloodTideTurns = Math.max(0, state.bloodTideTurns - 1);
  state.wormTurns = Math.max(0, state.wormTurns - 1);
  if (state.weaponCacheRespawnTurns > 0 && --state.weaponCacheRespawnTurns === 0) state.weaponCacheNodeId = cacheNode(mapData.nodes, state.chestNodeId, random);
}
