import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNetworkSession } from '../src/domain/network-session.mjs';
import { createBoardTrial, applyBoardCommand, advanceBoard } from '../src/domain/network-board.mjs';

test('默认骰子沿用当前游戏的2..8范围，且允许注入规则', () => {
  const mapData = { nodes: [{kind:1,edges:[[0,0]]}] };
  for (const [random, expected] of [[0,2],[0.999999,8]]) {
    const state = createBoardTrial({map:'fixture', mapData, players:[{sessionId:'a',slot:0}]});
    assert.equal(applyBoardCommand(state,'a','roll_dice',{}, {mapData,random:()=>random,now:()=>0}).ok,true);
    assert.equal(state.diceValue,expected);
  }
});

const humans = [{ sessionId: 'second', slot: 1 }, { sessionId: 'first', slot: 0 }];
const node = (kind, edges) => ({ kind, edges });
const linear = { nodes: [node(1, [[1, 0]]), node(0, [[2, 0]]), node(4, [[3, 0]]), node(7, [[0, 0]])] };
test('断线等待掷骰和分岔恢复同席，期限到达清席并取消实验', () => {
  let time = 0;
  const mapData = { nodes: [node(1, [[1, 0], [2, 0]]), node(0, [[0, 0]]), node(0, [[0, 0]])] };
  const session = createNetworkSession({ maps: { pirate: mapData }, now: () => time, recoveryMs: 100 });
  session.join('a', '甲'); session.join('b', '乙');
  assert.equal(session.command('a', 'start_board_trial', {}).ok, true);
  const generation = session.preparation.generation;
  session.command('a', 'board_load_ready', { generation });
  session.command('b', 'board_load_ready', { generation });
  const original = structuredClone(session.board);
  session.disconnect('a');
  time = 50; session.tick();
  assert.deepEqual(session.board, original);
  assert.equal(session.command('a', 'roll_dice', {}).error, 'PLAYER_OFFLINE');
  assert.equal(session.resume('a'), true);
  assert.equal(session.lobby.players.a.slot, 0);
  session.command('a', 'roll_dice', {});
  time = session.board.nextStepAt;
  session.tick();
  assert.equal(session.board.phase, 'branch_choice');
  const branch = structuredClone(session.board);
  const disconnectedAt = time;
  session.disconnect('a'); time = disconnectedAt + 99; session.tick();
  assert.deepEqual(session.board, branch);
  time = disconnectedAt + 100;
  assert.equal(session.canResume('a'), false);
  session.tick();
  assert.equal(session.board, null);
  assert.equal(session.lobby.players.a, undefined);
});

function setup(mapData = linear, value = 0) {
  let time = 1000;
  const deps = { mapData, random: () => value, now: () => time, minDice: 1, maxDice: 6 };
  const state = createBoardTrial({ map: 'fixture', players: humans, ...deps });
  return {
    state, deps,
    clock: (next) => { time = next; },
    roll: (payload, id = 'first') => applyBoardCommand(state, id, 'roll_dice', payload, deps),
    choose: (payload, id = 'first') => applyBoardCommand(state, id, 'choose_branch', payload, deps),
    tick: () => advanceBoard(state, deps),
  };
}
function unchanged(state, callback) {
  const before = structuredClone(state);
  assert.equal(callback().ok, false);
  assert.deepEqual(state, before);
}

test('创建纯状态，按大厅 slot 排序，全部真人从 kind=1 开始且钥匙为零', () => {
  const { state } = setup();
  assert.equal(state.version, 1);
  assert.equal(state.mode, 'movement_trial');
  assert.deepEqual(state.order, ['first', 'second']);
  assert.equal(state.turnSessionId, 'first');
  assert.equal(state.phase, 'await_roll');
  assert.deepEqual(state.players, { first: { nodeId: 0, keys: 0 }, second: { nodeId: 0, keys: 0 } });
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
  assert.throws(() => createBoardTrial({ map: 'fixture', mapData: linear, players: [{ ...humans[0], bot: true }] }));
  assert.throws(() => createBoardTrial({ map: 'fixture', mapData: linear, players: [] }));
  assert.throws(() => createBoardTrial({ map: 'fixture', mapData: { nodes: [] }, players: humans }));
});

test('仅当前玩家可掷骰，拒绝伪造点数、无效输入与未知命令，失败不改状态', () => {
  const run = setup();
  for (const id of ['second', 'missing', '__proto__']) unchanged(run.state, () => run.roll({}, id));
  for (const payload of [{ dice: 6 }, { value: 6 }, { diceValue: 6 }, null, 6, [], { anything: true }]) {
    unchanged(run.state, () => run.roll(payload));
  }
  unchanged(run.state, () => run.choose({ to: 1 }));
  unchanged(run.state, () => applyBoardCommand(run.state, 'first', 'teleport', {}, run.deps));
  assert.equal(run.roll().ok, true);
  assert.equal(run.state.diceValue, 1);
  assert.equal(run.state.nextStepAt, 1250);
  unchanged(run.state, () => run.roll());
});

test('骰子由注入 random 产生 1..6，非法随机值和时钟不改变状态', () => {
  for (let i = 0; i < 6; i += 1) {
    const run = setup(linear, i / 6);
    assert.equal(run.roll({}).ok, true);
    assert.equal(run.state.diceValue, i + 1);
  }
  const max = setup(linear, 0.999999);
  assert.equal(max.roll().ok, true);
  assert.equal(max.state.diceValue, 6);
  for (const value of [-0.1, 1, NaN, Infinity, undefined]) {
    const run = setup();
    run.deps.random = () => value;
    unchanged(run.state, () => run.roll());
  }
  const invalidClock = setup();
  invalidClock.clock(NaN);
  unchanged(invalidClock.state, () => invalidClock.roll());
});

test('clock 逐格推进、不追赶，path 不耗步，落点不会结算或再次掷骰', () => {
  const run = setup();
  const initial = structuredClone(run.state);
  assert.equal(run.tick(), false);
  assert.deepEqual(run.state, initial);
  run.roll();
  run.clock(1249);
  assert.equal(run.tick(), false);
  run.clock(5000);
  assert.equal(run.tick(), true);
  assert.equal(run.state.players.first.nodeId, 1);
  assert.equal(run.state.remainingSteps, 1);
  assert.equal(run.state.nextStepAt, 5250);
  assert.equal(run.tick(), false);
  run.clock(5249);
  assert.equal(run.tick(), false);
  run.clock(5250);
  assert.equal(run.tick(), true);
  assert.equal(run.state.players.first.nodeId, 2);
  assert.equal(run.state.remainingSteps, 0);
  assert.equal(run.state.phase, 'landing_pending');
  assert.deepEqual(run.state.trace, [0, 1, 2]);
  assert.equal(run.state.revision, 3);
  assert.equal(run.state.players.first.keys, 0);
  assert.match(run.state.notice, /尚未结算格子、回合、道具或小游戏/);
  unchanged(run.state, () => run.roll());
  unchanged(run.state, () => run.choose({ to: 3 }));
  const landed = structuredClone(run.state);
  run.clock(10000);
  assert.equal(run.tick(), false);
  assert.deepEqual(run.state, landed);
});

test('合法 fixture 通过命令自然抵达分岔，拒绝越权、非法目标与伪造费用', () => {
  const mapData = { nodes: [node(1, [[1, 0]]), node(0, [[2, 0], [3, 0], [4, 2]]),
    node(4, [[0, 0]]), node(6, [[0, 0]]), node(5, [[0, 0]])] };
  const run = setup(mapData);
  run.roll();
  run.clock(1250);
  run.tick();
  run.clock(1500);
  run.tick();
  assert.equal(run.state.phase, 'branch_choice');
  assert.deepEqual(run.state.branchOptions, [
    { to: 2, moveType: 'walk', keyCost: 0 }, { to: 3, moveType: 'walk', keyCost: 0 },
  ]);
  for (const payload of [{ to: 99 }, { to: 4 }, { to: '2' }, { to: 2, keyCost: 0 },
    { to: 2, cost: 0 }, { to: 2, moveType: 'cannon' }, { index: 0 }, {}, null]) {
    unchanged(run.state, () => run.choose(payload));
  }
  unchanged(run.state, () => run.choose({ to: 2 }, 'second'));
  unchanged(run.state, () => run.roll());
  const branch = structuredClone(run.state);
  assert.equal(run.tick(), false);
  assert.deepEqual(run.state, branch);
  assert.equal(run.choose({ to: 3 }).ok, true);
  assert.equal(run.state.players.first.nodeId, 3);
  assert.equal(run.state.phase, 'landing_pending');
  assert.deepEqual(run.state.trace, [0, 1, 3]);
});

test('分岔选择后继续 moving，下一格至少间隔250ms', () => {
  const run = setup({ nodes: [node(1, [[1, 0], [2, 0]]), node(0, [[3, 0]]),
    node(4, [[3, 0]]), node(5, [[0, 0]])] });
  run.roll();
  run.clock(1250);
  run.tick();
  assert.equal(run.choose({ to: 1 }).ok, true);
  assert.equal(run.state.phase, 'moving');
  assert.equal(run.state.nextStepAt, 1500);
  assert.equal(run.tick(), false);
  run.clock(1499);
  assert.equal(run.tick(), false);
  run.clock(1500);
  run.tick();
  assert.equal(run.state.phase, 'landing_pending');
  assert.deepEqual(run.state.trace, [0, 1, 3]);
});

test('零钥匙过滤收费大炮，单条可负担边自动走；无可用边安全停止', () => {
  const run = setup({ nodes: [node(1, [[1, 2], [2, 0]]), node(4, [[0, 0]]), node(4, [[0, 0]])] });
  run.roll();
  run.clock(1250);
  run.tick();
  assert.equal(run.state.players.first.nodeId, 2);
  assert.equal(run.state.players.first.keys, 0);
  assert.equal(run.state.phase, 'landing_pending');
  const blocked = setup({ nodes: [node(1, [[1, 2]]), node(4, [[0, 0]])] });
  blocked.roll();
  blocked.clock(1250);
  blocked.tick();
  assert.equal(blocked.state.phase, 'landing_pending');
  assert.deepEqual(blocked.state.trace, [0]);
});

for (const [map, filename] of [['pirate', 'pirate.json'], ['wreck', 'rusty-ruins.json']]) {
  test(`真实 ${map} 地图起点、全部邻接和移动方向来自注入 JSON`, () => {
    const mapData = JSON.parse(readFileSync(new URL(`../src/domain/maps/${filename}`, import.meta.url), 'utf8'));
    const start = mapData.nodes.findIndex((entry) => entry.kind === 1);
    assert.ok(start >= 0);
    for (const entry of mapData.nodes) {
      for (const [to] of entry.edges) assert.ok(Number.isInteger(to) && mapData.nodes[to]);
    }
    const run = setup(mapData, 0.999999);
    assert.equal(run.state.players.first.nodeId, start);
    run.roll();
    let time = 1250;
    for (let i = 0; i < 100 && run.state.phase !== 'landing_pending'; i += 1) {
      run.clock(time);
      const from = run.state.players.first.nodeId;
      run.tick();
      if (run.state.phase === 'branch_choice') {
        const expected = mapData.nodes[from].edges.filter(([, transition]) => transition !== 2)
          .map(([to]) => ({ to, moveType: 'walk', keyCost: 0 }));
        assert.deepEqual(run.state.branchOptions, expected);
        assert.equal(run.choose({ to: expected[0].to }).ok, true);
      }
      const to = run.state.players.first.nodeId;
      assert.ok(mapData.nodes[from].edges.some(([target, transition]) => target === to && transition !== 2));
      time += 250;
    }
    assert.equal(run.state.phase, 'landing_pending');
    assert.equal(run.state.remainingSteps, 0);
    for (let i = 1; i < run.state.trace.length; i += 1) {
      assert.ok(mapData.nodes[run.state.trace[i - 1]].edges.some(([to, transition]) => to === run.state.trace[i] && transition !== 2));
    }
  });
}
