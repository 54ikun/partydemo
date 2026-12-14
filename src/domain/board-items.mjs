import { resolveDamage } from './board-combat.mjs';
import { healedHp, LANDING_RULES, telemetry, changeKeys } from './board-rewards.mjs';
import { CANNON_KEY_COST, eventDamage, pickRespawn } from './board-rules.mjs';

export const ITEM_RULES = Object.freeze({
  key_magnet: { target: true, roll: true },
  star_pouch: { target: false, roll: true },
  spring_boots: { target: false, roll: true },
  boxing_glove: { target: true, damage: 30, roll: true },
  health_kit: { target: false, heal: 20, roll: true },
  wrecking_ball: { target: true, damage: 12, roll: true },
  rocket_skewer: { target: false, roll: true },
  swap_portal: { target: true, roll: false },
  cactus_disguise: { target: false, roll: true },
  giga_laser: { target: true, damage: 30, roll: true },
  nuke_barrel: { target: true, roll: true },
});
export const NORMAL_ITEMS = ['boxing_glove', 'health_kit', 'wrecking_ball', 'rocket_skewer', 'swap_portal', 'cactus_disguise', 'key_magnet', 'star_pouch', 'spring_boots'];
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
  const ids = nodes.flatMap((n, id) => [2, 3, 4, 5, 9, 10].includes(n.kind) && n.zone !== 'Dock' && id !== chest ? [id] : []);
  return ids.length ? pick(ids, random) : -1;
}
export function grantItem(player, superItem, random) {
  const item = pick(superItem ? SUPER_ITEMS : NORMAL_ITEMS, random);
  player.items.push(item);
  return item;
}
// One Astral Isles tile, including bridges. Use logical positions, never camera/animation offsets.
export function collectNearby(state, mapData, arrivingId) {
  state.droppedKeys = state.droppedKeys.filter(drop => {
    const origin = mapData.nodes[drop.nodeId]?.position;
    let nearest, best = Infinity;
    for (const id of state.order) {
      const player = state.players[id];
      const same = player.nodeId === drop.nodeId;
      // The victim must actually return, not recover the drop by standing still.
      if (id === drop.ownerId && !(same && id === arrivingId && origin)) continue;
      const pos = mapData.nodes[player.nodeId]?.position;
      const distance = same ? 0 : origin && pos ? Math.hypot(pos[0]-origin[0],pos[1]-origin[1],pos[2]-origin[2]) : Infinity;
      if (distance <= (mapData.nodes[drop.nodeId]?.zone ? 5.1 : 2.25) && distance < best) { nearest = id; best = distance; }
    }
    if (nearest === undefined) return true;
    changeKeys(state.players[nearest], drop.amount);
    state.lastPickup = { serial: (state.lastPickup?.serial ?? 0) + 1, playerId: nearest, amount: drop.amount };
    return false;
  });
}
export function collectAt(state, id, nodeId, random) {
  const player = state.players[id];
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
    player.nodeId = state.spawnNodes?.[id] ?? pickRespawn(mapData.nodes, state.chestNodeId);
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
  if ((item === 'swap_portal' && state.players[targetId].nodeId === state.homeNodeId)
    || (['rocket_skewer','swap_portal','spring_boots'].includes(item) && player.nodeId === state.homeNodeId))
    return '家园岛只能掷出 7 或 8 离开';
  return '';
}
// 调用方先验证，整个事务在草稿上执行；事件只供表现，不能回调伤害结算。
export function useItem(state, id, item, targetId, { mapData, random }) {
  const error = validateItem(state, id, item, targetId);
  if (error) throw new Error(error);
  const player = state.players[id], target = state.players[targetId], rule = ITEM_RULES[item];
  const from = player.nodeId, to = target?.nodeId ?? from;
  let gained = 0;
  const events = [], route = [];
  player.items.splice(player.items.indexOf(item), 1);
  telemetry(player).itemsUsed = (telemetry(player).itemsUsed ?? 0) + 1;
  state.usedItemThisTurn = true;
  if (item !== 'cactus_disguise') player.hasCactus = false;
  if (rule.heal) player.hp = healedHp(player.hp, player.maxHp, rule.heal);
  if (item === 'cactus_disguise') player.hasCactus = true;
  if (item === 'spring_boots') state.stepBonus = 3;
  if (item === 'star_pouch') gained = 12;
  if (item === 'key_magnet') {
    if (target.hasCactus) target.hasCactus = false;
    else {
      gained = Math.min(8, target.keys);
      changeKeys(target, -gained);
    }
  }
  if (gained) changeKeys(player, gained);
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
      collectNearby(state, mapData, id);
      for (const otherId of state.order) {
        const other = state.players[otherId];
        if (otherId !== id && other.nodeId === nodeId && !other.isSideSlot) events.push(hurtPlayer(state, otherId, 15, true, mapData));
      }
      player.isSideSlot = state.order.some(otherId => otherId !== id && state.players[otherId].nodeId === nodeId && !state.players[otherId].isSideSlot);
      collectNearby(state, mapData);
      collectAt(state, id, nodeId, random);
    }
  }
  if (item === 'swap_portal' && player.nodeId !== from) collectNearby(state, mapData, id);
  else if (state.local || state.c4) collectNearby(state, mapData);
  telemetry(player).damageDealt += events.reduce((sum, event) => sum + event.result.damage, 0);
  normalizeSlots(state);
  return { item, playerId: id, targetId, canRoll: rule.roll, events, route, from, to, gained };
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
  if (node.kind === 7) {
    if (node.itemId === undefined) item = grantItem(state.players[id], false, random);
    else {
      if (!Object.hasOwn(ITEM_RULES, node.itemId)) throw new Error('未知格子道具');
      item = node.itemId;
      state.players[id].items.push(item);
    }
  }
  if ([12,16,19].includes(node.kind)) {
    const normal = [], special = [];
    mapData.nodes.forEach((n, index) => {
      if (n.kind === 17 || n.kind === 15 && node.zone !== 'Home') special.push(index);
      if ([2,3,4,5,6,7,9,10,13].includes(n.kind) && n.zone !== 'Dock'
        && index !== state.chestNodeId && index !== state.weaponCacheNodeId) normal.push(index);
    });
    // One ticket per special route; limit pathological chains from a constant RNG.
    const candidates = node.kind === 19 ? special : state.fateVisits >= 5 ? normal : normal.concat(special);
    if (candidates.length) {
      state.players[id].nodeId = pick(candidates, random);
      if (mapData.nodes[state.players[id].nodeId].kind === 17) state.fateVisits = (state.fateVisits ?? 0) + 1;
      collectNearby(state, mapData, id);
      normalizeSlots(state);
    }
  }
  if (node.kind === 13) {
    const player = state.players[id];
    player.hp = healedHp(player.hp, player.maxHp, 6);
    changeKeys(player, 5);
  }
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
