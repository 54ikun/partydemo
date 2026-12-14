import { createBoardTurns, applyTurnsCommand, advanceTurns } from './board-turns.mjs';
import { CANNON_KEY_COST, spawnForSlot } from './board-rules.mjs';
const STEP_MS = 250;
const LANDING_NOTICE = '移动实验结束：尚未结算格子、回合、道具或小游戏。';

function optionsAt(state, mapData) {
  const player = state.players[state.turnSessionId];
  const node = mapData?.nodes?.[player.nodeId];
  if (!node || !Array.isArray(node.edges)) return null;
  return node.edges.map(([to, transition]) => ({
    to, moveType: transition === 2 ? 'cannon' : 'walk', keyCost: transition === 2 ? CANNON_KEY_COST : 0,
  })).filter((edge) => Number.isInteger(edge.to) && mapData.nodes[edge.to]
    && player.keys >= edge.keyCost);
}

function land(state) {
  state.phase = 'landing_pending';
  state.branchOptions = [];
  state.nextStepAt = 0;
  state.notice = LANDING_NOTICE;
}

function step(state, edge, mapData, time) {
  const player = state.players[state.turnSessionId];
  player.nodeId = edge.to;
  player.keys -= edge.keyCost;
  // 与 boardController.stepAlongEdge 一致：大炮和 kind=0 的 path 均不消耗骰子步数。
  if (edge.moveType !== 'cannon' && mapData.nodes[edge.to].kind !== 0) state.remainingSteps -= 1;
  state.trace.push(edge.to);
  state.branchOptions = [];
  state.phase = 'moving';
  state.nextStepAt = time + STEP_MS;
  state.notice = '服务器逐格移动中。';
  if (state.remainingSteps <= 0) land(state);
  state.revision += 1;
}

export function createBoardTrial({ map, mapData, players, random = Math.random, now = Date.now, ...options }) {
  if (options.mode === 'board_turns') return createBoardTurns({ map, mapData, players, random, now, ...options });
  const start = mapData?.nodes?.findIndex((node) => node.kind === 1) ?? -1;
  if (start < 0) throw new Error('地图缺少起点');
  if (!Array.isArray(players) || players.length === 0) throw new Error('缺少真人玩家');
  const sorted = [...players].sort((a, b) => a.slot - b.slot);
  const order = sorted.map((player) => player.sessionId);
  if (sorted.some((player) => player.bot || typeof player.sessionId !== 'string' || !player.sessionId)
    || new Set(order).size !== order.length) throw new Error('仅支持不同 sessionId 的真人玩家');
  // 创建不抽取随机数，也不启动移动计时；依赖只在对应命令中使用。
  void random;
  void now;
  return {
    version: 1, mode: 'movement_trial', map, phase: 'await_roll', turnSessionId: order[0], order,
    players: Object.fromEntries(sorted.map(p => [p.sessionId, { nodeId: spawnForSlot(mapData.nodes, p.slot), keys: 0 }])),
    diceValue: 0, remainingSteps: 0, branchOptions: [], revision: 0,
    notice: '仅进行一次权威掷骰移动实验，不结算格子、回合、道具或小游戏。',
    nextStepAt: 0, trace: [spawnForSlot(mapData.nodes, sorted[0].slot)],
  };
}

export function applyBoardCommand(state, id, type, payload, { mapData, random = Math.random, now = Date.now, minDice = 2, maxDice = 8 }) {
  if (state.mode === 'board_turns') return applyTurnsCommand(state, id, type, payload, { mapData, random, now, minDice, maxDice });
  const fail = (error) => ({ ok: false, error });
  if (!Object.hasOwn(state.players, id) || id !== state.turnSessionId) return fail('仅当前真人玩家可操作');
  if (payload !== undefined && (payload === null || typeof payload !== 'object' || Array.isArray(payload))) {
    return fail('无效命令参数');
  }
  const data = payload ?? {};
  if (type === 'roll_dice') {
    if (state.phase !== 'await_roll') return fail('当前阶段不可掷骰');
    if (Object.keys(data).length) return fail('骰子点数由服务器生成，不接受客户端参数');
    const value = random();
    const time = now();
    if (!Number.isFinite(value) || value < 0 || value >= 1 || !Number.isFinite(time)) return fail('无效随机数或时钟');
    if (!Number.isInteger(minDice) || !Number.isInteger(maxDice) || minDice < 1 || maxDice < minDice) return fail('无效骰子配置');
    state.diceValue = minDice + Math.floor(value * (maxDice - minDice + 1));
    state.remainingSteps = state.diceValue;
    state.phase = 'moving';
    state.nextStepAt = time + STEP_MS;
    state.notice = '服务器已掷骰，等待逐格移动。';
    state.revision += 1;
    return { ok: true };
  }
  if (type === 'choose_branch') {
    if (state.phase !== 'branch_choice') return fail('当前阶段不可选择路线');
    if (Object.keys(data).length !== 1 || !Object.hasOwn(data, 'to') || !Number.isInteger(data.to)) {
      return fail('仅接受服务器选项的目标节点 to');
    }
    const offered = state.branchOptions.find((edge) => edge.to === data.to);
    const edge = optionsAt(state, mapData)?.find((candidate) => candidate.to === data.to
      && candidate.moveType === offered?.moveType && candidate.keyCost === offered?.keyCost);
    const time = now();
    if (!offered || !edge || !Number.isFinite(time)) return fail('非法路线选项');
    if (time < state.nextStepAt) return fail('尚未到移动时间');
    step(state, edge, mapData, time);
    return { ok: true };
  }
  return fail('未知棋盘命令');
}

export function advanceBoard(state, { mapData, now = Date.now, ...dependencies }) {
  if (state.mode === 'board_turns') return advanceTurns(state, { mapData, now, ...dependencies });
  if (state.phase !== 'moving') return false;
  const time = now();
  if (!Number.isFinite(time) || time < state.nextStepAt) return false;
  if (state.remainingSteps <= 0) {
    land(state);
    state.revision += 1;
    return true;
  }
  const options = optionsAt(state, mapData);
  if (!options) {
    land(state);
    state.notice = '地图或节点数据异常，移动实验已停止，未进行任何结算。';
    state.revision += 1;
    return true;
  }
  if (options.length === 0) {
    land(state);
    state.revision += 1;
  } else if (options.length > 1) {
    state.phase = 'branch_choice';
    state.branchOptions = options;
    state.notice = '请选择服务器提供的路线。';
    state.revision += 1;
  } else {
    step(state, options[0], mapData, time);
  }
  return true;
}
