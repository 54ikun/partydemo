import test from 'node:test';
import assert from 'node:assert/strict';
import { rankMinigame, minigameResult } from '../src/domain/minigame-ranking.mjs';
import { createMinigameSettlement } from '../src/domain/minigame-rewards.mjs';
import { createMinigameRuntime, finishMinigame, MINIGAME_STEP } from '../src/domain/minigame-simulation.mjs';
import { createMinigame, stepMinigame } from '../src/minigames/plugins/breaking_blocks/simulation.mjs';
import { createMinigame as createCircle } from '../src/minigames/plugins/cannon_circle/simulation.mjs';
import { advanceTimer, eliminateRunner } from '../src/domain/minigame-gameplay.mjs';
import { settleMatch } from '../src/domain/board-rewards.mjs';
import { dodgeIntent } from '../src/minigames/plugins/cannon_circle/bot.mjs';
import { safeBlockIntent } from '../src/minigames/plugins/breaking_blocks/bot.mjs';

const ids = [3, 1, 0, 2];
const players = ids.map(id => ({ id }));
const entries = [100, 100, 80, 50].map((score, i) => ({
  playerId: ids[i], score, eliminatedAt: -1, jumps: i,
}));
const recipients = () => players.map(p => ({ ...p, keys: 4, goblets: 0, items: [] }));

test('阶段04 计分超时：100/100/80/50 → 1/1/3/4，同奖、独立统计和唯一顺序，重复结果不重发', () => {
  const runtime = createMinigameRuntime({
    id: 'breaking_blocks', players, seed: 2, durationSec: 2 * MINIGAME_STEP,
  }, {
    createMinigame,
    stepMinigame(state) {
      if (advanceTimer(state)) {
        state.players.forEach((p, i) => { p.score = entries[i].score; p.jumpSerial = entries[i].jumps; });
        finishMinigame(state, 'score');
      }
    },
  });
  assert.equal(runtime.advance(3 * MINIGAME_STEP, new Map()), 2);
  const { standings } = runtime.state;
  assert.equal(finishMinigame(runtime.state, 'score'), false);
  assert.deepEqual(standings.map(s => s.rank), [1, 1, 3, 4]);
  assert.deepEqual(standings.map(s => s.score), [100, 100, 80, 50]);
  assert.deepEqual(rankMinigame([...entries].reverse(), 'score', runtime.state.elapsed, ids), standings);

  let draws = 0;
  const settle = createMinigameSettlement(ids, 'score', () => { draws++; return .99; });
  const board = recipients().reverse();
  const get = id => board.find(p => p.id === id);
  const result = settle(standings, get);
  assert.deepEqual(result.order, ids);
  assert.deepEqual(result.stats.map(s => [s.jumps, s.won, s.lost]), [
    [0, true, false], [1, true, false], [2, false, false], [3, false, true],
  ]);
  assert.deepEqual(result.rewards.map(s => [s.keysAwarded, s.itemAwarded]), [
    [15, 'swap_portal'], [15, 'swap_portal'], [6, 'spring_boots'], [3, null],
  ]);
  assert.deepEqual(ids.map(id => get(id).keys), [19, 19, 10, 7]);
  assert.deepEqual(ids.map(id => get(id).telemetry.keysGained), [15, 15, 6, 3]);
  assert.deepEqual(ids.map(id => get(id).items), [['swap_portal'], ['swap_portal'], ['spring_boots'], []]);
  assert.deepEqual(ids.map(id => get(id).telemetry.minigamesLost), [0, 0, 0, 1]);
  const paid = structuredClone(board);
  assert.equal(settle(structuredClone(standings), get), null);
  assert.equal(draws, 3);
  assert.deepEqual(board, paid);
  settleMatch(board, 'mini');
  assert.deepEqual(ids.map(id => get(id).goblets), [1, 1, 0, 0]);
});

test('阶段04 生存模式：超时存活者并列，两个同帧淘汰者按出场先后，淘汰时间只记一次', () => {
  const state = createMinigame({ id: 'breaking_blocks', players, durationSec: MINIGAME_STEP });
  for (const p of state.players.slice(2)) { p.y = -2.2; p.vy = -1; }
  for (const b of state.blocks) {
    if (state.players.slice(2).some(p => Math.hypot(b.x - p.x, b.z - p.z) < 1)) {
      b.state = 'fallen'; b.timer = 1;
    }
  }
  stepMinigame(state);
  assert.equal(state.ended, true);
  assert.equal(eliminateRunner(state.players[2], 10), false);
  assert.equal(state.players[2].eliminatedAt, MINIGAME_STEP);
  const result = minigameResult(state.standings, ids, 'survival');
  assert.deepEqual(result.order, ids);
  assert.deepEqual(result.standings.map(s => [s.rank, s.eliminated]), [[1, false], [1, false], [3, true], [4, true]]);
});

test('阶段04 八人全员并列：展示顺序打乱后仍按出场顺序行动，不误记末名', () => {
  const seats = [6, 3, 0, 4, 7, 2, 5, 1];
  const players = seats.map(id => ({ id, keys: 0, items: [] }));
  const ranks = rankMinigame(seats.map(playerId => ({ playerId, eliminatedAt: -1 })), 'survival', 14);
  const settle = createMinigameSettlement(seats, 'survival', () => 0);
  const result = settle(ranks.reverse(), id => players.find(p => p.id === id));
  assert.deepEqual(result.order, seats);
  assert.ok(players.every(p => p.keys === 15 && p.items[0] === 'rocket_skewer'));
  assert.ok(players.every(p => p.telemetry.minigamesWon === 1 && p.telemetry.minigamesLost === 0));
});

test('阶段04 缺席、重复、未知 ID 与非法名次在任何抽奖或入账前拒绝', () => {
  const ranks = rankMinigame(entries, 'score', 4);
  const board = recipients();
  const settle = createMinigameSettlement(ids, 'score', () => assert.fail('不应消耗随机数'));
  assert.throws(() => createMinigameSettlement([1, 1], 'score', Math.random), /ID/);
  assert.throws(() => rankMinigame(entries.slice(1), 'score', 4, ids), /ID/);
  for (const bad of [ranks.slice(1), [...ranks.slice(0, 3), ranks[0]],
    ...[{ playerId: 99 }, { playerId: undefined }, { rank: 1 }, { score: NaN }].map(patch =>
      [...ranks.slice(0, 3), { ...ranks[3], ...patch }])]) {
    assert.throws(() => settle(bad, id => board.find(p => p.id === id)), /ID|结果无效/);
  }
  assert.throws(() => settle(ranks, id => board.slice(0, 3).find(p => p.id === id)), /奖励对象/);
  assert.deepEqual(board, recipients());
});

test('阶段04 两款 AI 只读决策、输出合法逻辑帧，保持躲避跳跃和最近安全落点策略', () => {
  const state = createCircle({ id: 'cannon_circle', players });
  const p = state.players[0];
  state.balls.push({ x: p.x - .2, z: p.z, vx: 2, vz: 0 });
  const before = structuredClone(state);
  const dodge = dodgeIntent(state, p, () => .1, 18);
  assert.equal(dodge.primaryPressed, true);
  assert.ok(dodge.moveX > 0);
  assert.deepEqual(state, before);

  const tiles = createMinigame({ id: 'breaking_blocks', players });
  const runner = tiles.players[0];
  runner.aiTimer = 0;
  const initial = structuredClone(tiles);
  const { intent, memory } = safeBlockIntent(tiles, runner, () => .5, 6);
  assert.deepEqual(tiles, initial);
  assert.deepEqual([memory.aiTargetX, memory.aiTargetZ], [2.25, 2.25]);
  for (const input of [dodge, intent]) {
    assert.ok(Math.hypot(input.moveX, input.moveZ) <= 1);
    for (const action of ['primary', 'secondary']) {
      for (const suffix of ['', 'Pressed', 'Released']) assert.equal(typeof input[action + suffix], 'boolean');
    }
  }
});
