import { normalizeSlots, cacheNode, collectAt, collectNearby, hurtPlayer, useItem, validateItem, preTurn, landExtension, roundExtensions } from './board-items.mjs';
import { healedHp, LANDING_RULES, telemetry, changeKeys } from './board-rewards.mjs';
import { CANNON_KEY_COST, spaceAmount, eventDamage, remainingAfterEdge, pickChest, spawnForSlot } from './board-rules.mjs';
import { grantItem } from './board-items.mjs';

export const C1_LIMITS = 'C1受限回合：道具格/武器补给不发道具，地图机关不触发；整轮直接继续，不运行小游戏或终局领奖。';
const STEP_MS = 250;
function open(state, phase, time, choices = []) {
  state.itemPreview = null;
  state.phase = phase;
  state.branchOptions = phase === 'branch_choice' ? choices : [];
  state.window = { id: `${state.generation}:${++state.windowSerial}`, deadline: time + state.operationMs, choices,
    keyCosts: phase === 'chest_choice' ? { buy: state.chestKeyCost } : phase === 'cannon_choice' ? { fire: CANNON_KEY_COST } : {} };
}
function moving(state, time, stage) {
  state.phase = 'moving'; state.window = null; state.branchOptions = [];
  state.stage = stage; state.nextStepAt = time + STEP_MS / (state.matchRules?.fastWalk ? 1.5 : 1);
}
function emit(state, type, data = {}) {
  if (state.local) (state.events ??= []).push({ type, ...data });
}
function finish(state, time, deps) {
  state.fateVisits = 0;
  collectNearby(state, deps.mapData);
  normalizeSlots(state);
  state.completedTurns++;
  const index = (state.order.indexOf(state.turnSessionId) + 1) % state.order.length;
  if (!index) state.round++;
  state.turnSessionId = state.order[index];
  emit(state, 'turn_finished', { roundEnded: index === 0 });
  state.remainingSteps = 0; state.diceValue = 0;
  state.trace = [state.players[state.turnSessionId].nodeId];
  state.usedItemThisTurn = false;
  state.stepBonus = 0;
  if (state.c2 && !state.local) {
    if (!index && !state.c4) roundExtensions(state, deps);
    if (index || !state.c3) preTurn(state, state.turnSessionId, deps);
  }
  open(state, 'await_roll', time);
  if ((state.local || state.c3) && index === 0) { state.phase = 'round_pending'; state.window = null; }
}
function damage(state, player, amount, drop, mapData) {
  emit(state, 'damage', hurtPlayer(state, state.turnSessionId, amount, drop, mapData));
}
function landing(state, deps, time) {
  const player = state.players[state.turnSessionId], node = deps.mapData.nodes[player.nodeId];
  const origin = player.nodeId;
  let reward;
  state.notice = '服务器已结算落点。';
  emit(state, 'landing', { nodeId: player.nodeId, kind: node.kind });
  if (player.nodeId !== state.chestNodeId || node.zone && [4,5,10].includes(node.kind)) {
    if ([4, 5, 10].includes(node.kind)) {
      const amount = node.amount ?? spaceAmount(node.kind);
      changeKeys(player, amount);
      state.mineKeys += 3;
      state.notice = `钥匙 +${amount}，矿山岛 +3`;
    } else if (node.kind === 14) {
      state.notice = `暴富！领取矿山岛的 ${state.mineKeys} 把钥匙`;
      changeKeys(player, state.mineKeys);
      state.mineKeys = 0;
    } else if (node.kind === 15) {
      state.notice = `掷出 ${state.diceValue}，留在家园岛。需要 7 或 8 点`;
    } else if (node.kind === 18) {
      if (node.prize === 'death') {
        player.hasCactus = false;
        damage(state, player, Math.max(30, player.hp), true, deps.mapData);
        state.notice = '命运岛：死亡，已在起点复活';
      } else if (node.prize === 'keys') {
        changeKeys(player, 30);
        state.notice = '命运岛：钥匙 +30';
      } else if (node.prize === 'items') {
        for (let i = 0; i < 3; i++) grantItem(player, false, deps.random);
        state.notice = '命运岛：获得 3 件道具';
      } else if (node.prize === 'trophy') {
        player.goblets++;
        state.notice = '命运岛：圣杯 +1';
      }
    }
    else if ([2, 3].includes(node.kind)) player.hp = healedHp(player.hp, player.maxHp, spaceAmount(node.kind));
    else if (node.kind === 6) damage(state, player, eventDamage(LANDING_RULES.minTrapDamage, deps.random), true, deps.mapData);
    else if (node.kind === 9) {
      const claim = state.reaperClaims[player.nodeId];
      if (!claim) { open(state, 'reaper_choice', time, ['keys', 'hp']); return; }
      if (claim.ownerId !== state.turnSessionId) {
        const owner = state.players[claim.ownerId];
        if (player.hasCactus) player.hasCactus = false;
        else if (claim.mode === 'keys') { const amount = Math.min(10, player.keys); changeKeys(player, -amount); changeKeys(owner, amount); }
        else { damage(state, player, 8, false, deps.mapData); owner.hp = healedHp(owner.hp, owner.maxHp, 8); telemetry(owner).damageDealt += 8; emit(state, 'reaper_damage', { playerId: claim.ownerId, amount: 8 }); }
      }
    } else if ([7,8,12,13,16,19].includes(node.kind)) {
      if (state.c2 || (state.local && (node.kind >= 12 || node.itemId))) {
        const result = landExtension(state, state.turnSessionId, deps);
        reward = result.item;
        const dest = deps.mapData.nodes[player.nodeId];
        state.notice = reward ? '已领取格上道具' : dest.kind === 17 ? `命运岛：进入第 ${dest.lane + 1} 条路线`
          : dest.kind === 15 ? '抵达家园岛，掷出 7 或 8 点离开' : [12,16,19].includes(node.kind) ? `星门传送至 ${player.nodeId} 号格`
          : node.kind === 13 ? '双重补给：恢复 6 生命，获得 5 把钥匙' : '地图事件已结算';
      } else if (state.local) { state.phase = 'extension_pending'; state.window = null; emit(state, 'landing_extension', { nodeId: player.nodeId }); return; }
      else state.notice = node.kind === 7 ? 'C1限制：此道具格不发放道具，未调用本地结算。' : 'C1限制：此地图机关不触发，未调用本地结算。';
    }
  }
  state.lastLanding = { playerId: state.turnSessionId, nodeId: player.nodeId, origin, reward, notice: state.notice, turn: state.completedTurns + 1 };
  state.phase = 'landing_pending'; state.window = null; state.branchOptions = []; state.nextStepAt = time + 600;
  if (node.kind >= 14 || [15,17].includes(deps.mapData.nodes[player.nodeId].kind)) state.nextStepAt = time + 1200;
}
function edges(state, deps) {
  return deps.mapData.nodes[state.players[state.turnSessionId].nodeId].edges.map(([to, t]) => ({ to, moveType: t === 2 ? 'cannon' : 'walk', keyCost: t === 2 ? CANNON_KEY_COST : 0 }));
}
function step(state, edge, deps, time) {
  const player = state.players[state.turnSessionId];
  changeKeys(player, -edge.keyCost);
  if (edge.moveType === 'walk') telemetry(player).stepsWalked = (telemetry(player).stepsWalked ?? 0) + 1;
  player.isSideSlot = state.order.some(id => id !== state.turnSessionId && state.players[id].nodeId === edge.to && !state.players[id].isSideSlot);
  player.nodeId = edge.to;
  state.remainingSteps = remainingAfterEdge(state.remainingSteps, edge.moveType === 'cannon', deps.mapData.nodes[edge.to].kind === 0);
  state.trace.push(edge.to);
  collectNearby(state, deps.mapData, state.turnSessionId);
  if (state.c2) collectAt(state, state.turnSessionId, edge.to, deps.random);
  emit(state, 'moved', { playerId: state.turnSessionId, edge });
  // 到格扣步、拾取后允许单机补给扩展；基础宝箱/大炮顺序仍由核心控制。
  if (state.local) { state.phase = 'arrival_pending'; state.window = null; }
  else afterArrival(state, time);
}
function afterArrival(state, time) {
  const player = state.players[state.turnSessionId];
  if (player.nodeId === state.chestNodeId && player.keys >= state.chestKeyCost) open(state, 'chest_choice', time, ['buy', 'skip']);
  else moving(state, time, 'arrived');
}
export function createBoardTurns({ map, mapData, players, generation, now = Date.now, random = Math.random, maxHp = 30, startKeys = 35, chestKeyCost = 40, operationMs = 30_000, local = false, c2 = false, weaponCacheRespawnTurns = 3 }) {
  const order = [...players].sort((a,b) => a.slot-b.slot).map(p => p.sessionId);
  const start = mapData.nodes.findIndex(n => n.kind === 1);
  if (start < 0 || order.length < 2 || new Set(order).size !== order.length || (!local && players.some(p => p.bot))) throw new Error('C1需要合法地图及至少两名不同真人');
  const spawnNodes = mapData.nodes[start].slot === undefined ? undefined :
    Object.fromEntries(players.map(p => [p.sessionId, spawnForSlot(mapData.nodes, p.spawnSlot ?? p.slot)]));
  const first = spawnNodes?.[order[0]] ?? start;
  const state = { version: 2, mode: 'board_turns', map, generation, phase: 'await_roll', turnSessionId: order[0], order,
    spawnNodes, mineKeys: 0, homeNodeId: mapData.nodes.findIndex(n => n.kind === 15),
    players: Object.fromEntries(order.map(id => [id, { nodeId: spawnNodes?.[id] ?? start, keys: startKeys, hp: maxHp, maxHp, goblets: 0, hasCactus: false, items: [], nukeTurns: 0, isSideSlot: !spawnNodes && id !== order[0] }])),
    chestKeyCost, chestNodeId: pickChest(mapData.nodes, [first], -1, random), reaperClaims: {}, droppedKeys: [],
    round: 1, completedTurns: 0, diceValue: 0, remainingSteps: 0, branchOptions: [], trace: [first], revision: 0,
    notice: C1_LIMITS, limits: C1_LIMITS, nextStepAt: 0, windowSerial: 0, window: null, operationMs, stage: 'depart', lastLanding: null };
  Object.assign(state, { c2, usedItemThisTurn: false, bloodTideTurns: 0, wormTurns: 0, weaponCacheNodeId: -1, weaponCacheRespawnTurns: 0, cacheRespawnRounds: weaponCacheRespawnTurns });
  if (c2) {
    state.weaponCacheNodeId = cacheNode(mapData.nodes, state.chestNodeId, random);
    state.notice = state.limits = 'C2权威棋盘：道具与机关已开放；无联机小游戏、奖励或终局。';
  }
  if (local) { state.local = true; state.events = []; state.limits = ''; }
  open(state, 'await_roll', now());
  return state;
}
function execute(state, type, data, deps, time) {
  state.itemPreview = null;
  const player = state.players[state.turnSessionId];
  if (type === 'use_item') {
    const result = useItem(state, state.turnSessionId, data.itemId, data.targetId, deps);
    state.lastItem = { ...result, serial: state.windowSerial };
    if (result.canRoll) open(state, 'await_roll', time);
    else finish(state, time, deps);
  } else if (type === 'roll_dice') {
    collectNearby(state, deps.mapData);
    const min = deps.minDice ?? 2, max = deps.maxDice ?? 8, value = deps.random();
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || !Number.isFinite(value) || value < 0 || value >= 1) throw new Error('无效骰子配置或随机数');
    state.diceValue = min + Math.floor(value * (max-min+1));
    state.remainingSteps = state.diceValue + (state.stepBonus ?? 0);
    state.notice = state.stepBonus ? '弹簧靴额外前进 3 步' : '服务器已掷骰。';
    if (player.nodeId === state.homeNodeId) {
      state.remainingSteps = Number(state.diceValue > 6);
      state.notice = state.remainingSteps ? '家园岛：前往出口' : '家园岛：点数不足';
    }
    state.stepBonus = 0;
    moving(state, time, 'depart');
  } else if (type === 'choose_branch') step(state, state.branchOptions.find(e => e.to === data.to), deps, time);
  else if (state.phase === 'chest_choice') {
    if (data.choice === 'buy') {
      changeKeys(player, -state.chestKeyCost); player.goblets++;
      state.chestNodeId = pickChest(deps.mapData.nodes, Object.values(state.players).map(p => p.nodeId), state.chestNodeId, deps.random);
    }
    moving(state, time, 'arrived');
  } else if (state.phase === 'cannon_choice') {
    if (data.choice === 'fire') step(state, edges(state, deps).find(e => e.moveType === 'cannon'), deps, time);
    else moving(state, time, 'depart');
  } else if (state.phase === 'reaper_choice') {
    state.reaperClaims[player.nodeId] = { ownerId: state.turnSessionId, mode: data.choice };
    state.lastLanding = { playerId: state.turnSessionId, nodeId: player.nodeId, notice: '服务器已登记死神契约。', turn: state.completedTurns + 1 };
    state.phase = 'landing_pending'; state.window = null; state.nextStepAt = time + 600;
  }
  state.revision++;
}
export function applyTurnsCommand(state, id, type, payload, dependencies) {
  const fail = error => ({ ok: false, error });
  if (id !== state.turnSessionId || !Object.hasOwn(state.players, id)) return fail('仅当前玩家可操作');
  const time = (dependencies.now ?? Date.now)();
  if (!Number.isFinite(time)) return fail('无效时钟');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !state.window || payload.windowId !== state.window.id) return fail('旧窗口或无效参数');
  if (time >= state.window.deadline) return fail('操作窗口已过期');
  const allowed = state.phase === 'await_roll' ? 'roll_dice' : state.phase === 'branch_choice' ? 'choose_branch' : 'board_choice';
  const itemCommand = (type === 'use_item' || type === 'preview_item') && state.c2 && state.phase === 'await_roll';
  if (type !== allowed && !itemCommand) return fail('当前阶段不可执行此命令');
  const fields = itemCommand ? ['windowId', 'itemId', 'targetId'] : allowed === 'roll_dice' ? ['windowId'] : allowed === 'choose_branch' ? ['windowId','to'] : ['windowId','choice'];
  if (Object.keys(payload).length !== fields.length || fields.some(k => !Object.hasOwn(payload,k))) return fail('无效参数');
  if (allowed === 'choose_branch' && !state.branchOptions.some(e => e.to === payload.to && Number.isInteger(payload.to))) return fail('非法路线');
  if (allowed === 'board_choice' && !state.window.choices.includes(payload.choice)) return fail('非法选择');
  if (itemCommand) {
    const cancel = type === 'preview_item' && payload.itemId === null && payload.targetId === null;
    const error = !cancel && validateItem(state, id, payload.itemId, payload.targetId);
    if (error) return fail(error);
    if (type === 'preview_item') {
      state.itemPreview = cancel ? null : { itemId: payload.itemId, targetId: payload.targetId };
      state.revision++;
      return { ok:true };
    }
    if (state.itemPreview && (payload.itemId !== state.itemPreview.itemId || payload.targetId !== state.itemPreview.targetId)) return fail('目标已切换');
  }
  const draft = structuredClone(state);
  try { execute(draft, type, payload, { ...dependencies, random: dependencies.random ?? Math.random }, time); }
  catch { return fail('规则执行失败，状态未修改'); }
  Object.assign(state, draft);
  return { ok: true };
}
export function advanceTurns(state, dependencies) {
  if (state.phase === 'blocked') return false;
  const draft = structuredClone(state);
  try {
    if (!advanceTurnsDraft(draft, dependencies)) return false;
    Object.assign(state, draft);
  } catch {
    // 不提交已扣费/已移动的草稿；异常状态只发布一次明确停止，避免异常逃出模拟循环。
    state.phase = 'blocked'; state.window = null; state.branchOptions = []; state.nextStepAt = 0;
    state.notice = '地图或回合状态异常，C1已安全停止；未提交本次推进。';
    state.revision++;
  }
  return true;
}
function advanceTurnsDraft(state, dependencies) {
  const time = (dependencies.now ?? Date.now)(), deps = { ...dependencies, random: dependencies.random ?? Math.random };
  if (!Number.isFinite(time)) return false;
  if (state.window) {
    // 当前玩家离线：保持原窗口（恢复时刷新代号/截止），不代操作；移动与已结算轮转不停。
    if (deps.isOnline && !deps.isOnline(state.turnSessionId) || time < state.window.deadline) return false;
    const data = state.phase === 'await_roll' ? {} : state.phase === 'branch_choice' ? { to: state.branchOptions[0].to }
      : { choice: state.phase === 'chest_choice' ? 'skip' : state.phase === 'cannon_choice' ? 'stay' : 'keys' };
    const type = state.phase === 'await_roll' ? 'roll_dice' : state.phase === 'branch_choice' ? 'choose_branch' : 'board_choice';
    execute(state, type, data, deps, time);
    return true;
  }
  if (time < state.nextStepAt) return false;
  if (state.phase === 'landing_pending') {
    const tile = deps.mapData.nodes[state.players[state.turnSessionId].nodeId];
    if (tile.kind === 17 || tile.kind === 18) {
      // Each lane segment uses the normal movement and local animation barrier.
      state.remainingSteps = 1;
      moving(state, time, 'depart');
    } else finish(state, time, deps);
    state.revision++; return true;
  }
  if (state.phase !== 'moving') return false;
  const options = edges(state, deps), player = state.players[state.turnSessionId];
  if (state.stage === 'arrived' && options.some(e => e.moveType === 'cannon' && player.keys >= e.keyCost)) open(state, 'cannon_choice', time, ['stay', 'fire']);
  else if (state.remainingSteps <= 0) landing(state, deps, time);
  else {
    const walk = options.filter(e => e.moveType === 'walk');
    if (!walk.length) { state.phase = 'blocked'; state.notice = '地图无步行出口，C1已显式停止。'; }
    else if (walk.length > 1) open(state, 'branch_choice', time, walk);
    else step(state, walk[0], deps, time);
  }
  state.revision++; return true;
}
// 仅本地会话可调用；动画确认只释放编排屏障，不重复结算。
export function beginLocalTurn(state, { order, playerId, round }, time) {
  if (!state.local) throw new Error('非本地会话');
  state.order = order; state.turnSessionId = playerId; state.round = round;
  state.remainingSteps = 0; state.diceValue = 0; state.trace = [state.players[playerId].nodeId];
  open(state, 'await_roll', time);
}
export function endLocalExtension(state, time) {
  if (!state.local) throw new Error('非本地会话');
  state.phase = 'landing_pending'; state.window = null; state.nextStepAt = time;
}
export function continueLocalTurns(state, time) {
  if (!state.local) throw new Error('非本地会话');
  if (state.phase === 'arrival_pending') {
    afterArrival(state, time);
    // The local walk animation already consumed this edge's travel time.
    if (state.phase === 'moving' && state.remainingSteps > 0) state.nextStepAt = time;
  }
  else if (state.phase === 'extension_pending') {
    state.phase = 'landing_pending'; state.nextStepAt = time;
  }
}
export function continueNetworkRound(state, time) {
  if (!state.c3 || state.phase !== 'round_pending') throw new Error('无效C3整轮屏障');
  open(state, 'await_roll', time);
  state.revision++;
}
export function resumeTurns(state, id, time) {
  if (state.turnSessionId !== id || !state.window) return;
  open(state, state.phase, time, state.window.choices);
  state.revision++;
}
