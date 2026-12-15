import test from 'node:test';
import assert from 'node:assert/strict';
import { seededRandom, validIntent } from '../src/domain/minigame-simulation.mjs';
import { discoverMinigames } from '../src/domain/minigame-discovery.mjs';
import { rankMinigame } from '../src/domain/minigame-ranking.mjs';
import { createNetworkSession } from '../src/domain/network-session.mjs';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as simulation from '../src/domain/minigame-simulation.mjs';

const plugins = new Map((await discoverMinigames()).entries.map(entry => [entry.manifest.id, entry.simulation]));

test('C3 实际单机driver固定步长复用核心，网络driver绝不本地结算', () => {
  const source = readFileSync(new URL('../src/minigames/kit/simulation.ts', import.meta.url), 'utf8');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, require: () => simulation, Map, Set });
  for (const [id, rules] of plugins) {
    const { createMinigame, stepMinigame } = rules;
    let result;
    const ctx = { players: [{ id: 0, control: 'local' }, { id: 1, control: 'ai' }], durationSec: 0.5, seed: 9, finish(s) { result = s; } };
    const driver = exports.simulationDriver(ctx, id, rules);
    const direct = createMinigame({ id, players: [{ id: 0 }, { id: 1, ai: true }], durationSec: 0.5 });
    const random = seededRandom(9);
    while (!result) driver(1 / 30, new Map());
    while (!direct.ended) stepMinigame(direct, new Map(), random);
    assert.deepEqual(result, direct.standings);
    const before = structuredClone(direct);
    const projection = exports.simulationDriver({ ...ctx, authority: () => direct, finish() { throw new Error('不得本地结算'); } }, id);
    assert.equal(projection(10, new Map()), direct); assert.deepEqual(direct, before);
  }
});

for (const id of ['cannon_circle', 'breaking_blocks']) test(`C3 ${id}同seed确定性、两人结束幂等`, () => {
  const { createMinigame, stepMinigame } = plugins.get(id);
  const run = () => {
    const s = createMinigame({ id, players: [{ id: 0 }, { id: 1, ai: true }] });
    const rng = seededRandom(123);
    while (!s.ended) stepMinigame(s, new Map([[0, { moveX: 1, moveZ: 0, primary: true, secondary: false }]]), rng);
    return s;
  };
  const a = run(); assert.deepEqual(a, run()); assert.equal(a.standings.length, 2);
  const before = structuredClone(a); assert.equal(stepMinigame(a), false); assert.deepEqual(a, before);
  const boundary = createMinigame({ id, players: [{ id: 0 }, { id: 1 }] });
  for (let i = 0; i < 100; i++) stepMinigame(boundary, new Map([[0, { moveX: 1, moveZ: 0, primary: true, secondary: false }]]), seededRandom(i));
  assert.ok(id === 'cannon_circle' ? Math.hypot(boundary.players[0].x, boundary.players[0].z) <= 5.750001 : Math.abs(boundary.players[0].x) <= 5.6);
  assert.throws(() => createMinigame({ id, players: [{ id: 0 }] }));
});
test('C3 炮弹碰撞、跳跃免碰、方块淘汰及排名边界', () => {
  const cannonRules = plugins.get('cannon_circle'), blockRules = plugins.get('breaking_blocks');
  const cannon = cannonRules.createMinigame({ players: [{ id: 0 }, { id: 1 }] });
  const a = cannon.players[0], b = cannon.players[1];
  b.x = a.x; b.z = a.z; b.y = 1.2;
  cannon.balls.push({ id: 1, x: a.x, y: 0.55, z: a.z, vx: 0, vz: 0, life: 2 });
  cannonRules.stepMinigame(cannon); assert.equal(a.alive, false); assert.equal(b.alive, true); assert.equal(cannon.standings[0].playerId, 1);
  const blocks = blockRules.createMinigame({ players: [{ id: 0 }, { id: 1 }] });
  for (const block of blocks.blocks) { block.state = 'fallen'; block.timer = 2.4; }
  for (const p of blocks.players) p.y = -2.19;
  blocks.players[0].vy = -2; blocks.players[1].vy = -2;
  blockRules.stepMinigame(blocks); assert.equal(blocks.ended, true); assert.ok(blocks.players.every(p => !p.alive));
  assert.deepEqual(blocks.standings.map(s => s.rank), [1, 2]);
  assert.deepEqual(rankMinigame([{ playerId: 0, score: 5, eliminatedAt: -1 }, { playerId: 1, score: 5, eliminatedAt: -1 }], 'score', 1).map(s => s.rank), [1, 1]);
  assert.deepEqual(rankMinigame([{ playerId: 0, eliminatedAt: -1 }, { playerId: 1, eliminatedAt: -1 }], 'survival', 1).map(s => s.rank), [1, 1]);
  assert.equal(validIntent({ moveX: NaN, moveZ: 0, primary: false, secondary: false }), false);
});

const map = JSON.parse(readFileSync(new URL('../src/domain/maps/astral.json', import.meta.url)));
function fixture() {
  let clock = 1000;
  const session = createNetworkSession({ maps: { astral: map }, now: () => clock, random: seededRandom(11), boardRules: { minigame: { introMs: 10, resultMs: 10, durationSec: 0.3 } } });
  session.join('a', '甲'); session.join('b', '乙');
  assert.equal(session.command('a', 'start_board_minigames', {}).ok, true);
  const generation = session.preparation.generation;
  session.command('a', 'board_load_ready', { generation }); session.command('b', 'board_load_ready', { generation });
  return { session, advance(ms) { clock += ms; return session.tick(); } };
}
for (const [round, game] of [[2, 'cannon_circle'], [3, 'breaking_blocks']]) test(`C3 ${game} 输入非法/越权/过期/旧代次、断线清输入、结果奖励一次及返回棋盘`, () => {
  const f = fixture(), s = f.session;
  s.board.phase = 'round_pending'; s.board.round = round; s.board.window = null;
  f.advance(1);
  const mini = s.snapshot().minigame, generation = mini.generation;
  assert.equal(mini.simulation.id, game);
  assert.equal(mini.simulation.durationSec, .3);
  const before = structuredClone(s.board.players);
  const intent = { moveX: 1, moveZ: 0, primary: false, secondary: false };
  const send = (id, extra = {}) => s.command(id, 'minigame_input', { generation, tick: mini.simulation.tick, intent, ...extra });
  assert.equal(send('a').ok, false);
  for (const id of ['a', 'b']) assert.equal(s.command(id, 'minigame_ready', { generation }).ok, true);
  f.advance(1); f.advance(11);
  assert.equal(send('a', { playerId: 'b' }).ok, false);
  assert.equal(send('a', { generation: 'old' }).ok, false);
  assert.equal(send('a', { tick: -100 }).ok, false);
  assert.equal(send('a', { intent: { ...intent, moveX: Infinity } }).ok, false);
  assert.equal(send('a').ok, true); assert.equal(send('a').ok, false);
  s.disconnect('a'); const x = mini.simulation.players[0].x;
  f.advance(100); assert.equal(mini.simulation.players[0].x, x);
  s.resume('a'); f.advance(100); assert.equal(mini.simulation.players[0].x, x);
  const restored = s.snapshot().minigame;
  assert.equal(restored.generation, generation);
  assert.equal(restored.simulation.tick, 12);
  f.advance(110); assert.equal(mini.phase, 'result');
  assert.equal(mini.simulation.tick, 18);
  assert.equal(mini.rewards.length, 2);
  for (const reward of mini.rewards) {
    const id = mini.ids[reward.playerId];
    assert.equal(s.board.players[id].keys, before[id].keys + reward.keysAwarded);
    assert.equal(s.board.players[id].items.at(-1), reward.itemAwarded);
  }
  const players = structuredClone(s.board.players); f.advance(1); assert.deepEqual(s.board.players, players);
  assert.equal(send('a').ok, false);
  f.advance(11); assert.equal(s.snapshot().minigame, null); assert.equal(s.board.phase, 'await_roll'); assert.ok(s.board.window);
  assert.deepEqual(s.board.order, mini.rewards.map(row => mini.ids[row.playerId]));
});
test('阶段04 内存服务端按席位映射奖励，不加 AI，结果展示顺序不影响下轮', () => {
  const f = fixture(), s = f.session;
  s.board.phase = 'round_pending'; s.board.round = 2; s.board.window = null;
  f.advance(1);
  const mini = s.snapshot().minigame;
  const [first, second] = mini.ids;
  assert.deepEqual(mini.simulation.players.map(p => p.ai), [false, false]);
  const before = structuredClone(s.board.players);
  for (const id of mini.ids) s.command(id, 'minigame_ready', { generation: mini.generation });
  f.advance(1); f.advance(11);
  const p = mini.simulation.players[0];
  mini.simulation.balls.push({ id: 1, x: p.x, z: p.z, y: .55, vx: 0, vz: 0, life: 1 });
  f.advance(20);
  assert.equal(mini.phase, 'result');
  assert.deepEqual(mini.rewards.map(r => [r.playerId, r.rank, r.keysAwarded]), [[1, 1, 15], [0, 2, 10]]);
  assert.equal(s.board.players[first].keys, before[first].keys + 10);
  assert.equal(s.board.players[second].keys, before[second].keys + 15);
  assert.equal(s.board.players[first].telemetry.minigamesLost, 1);
  assert.equal(s.board.players[second].telemetry.minigamesWon, 1);
  mini.simulation.standings.reverse();
  mini.rewards.reverse();
  f.advance(11);
  assert.deepEqual(s.board.order, [second, first]);
  assert.equal(s.board.turnSessionId, second);
});

test('阶段02 内存服务端只按逻辑时间推进，超时正常发奖一次，异常终止不发奖', t => {
  const log = t.mock.method(console, 'error', () => {});
  for (const broken of [false, true]) {
    const f = fixture(), s = f.session;
    const board = s.board;
    board.phase = 'round_pending'; board.round = 2; board.window = null;
    f.advance(1);
    const mini = s.snapshot().minigame;
    const before = structuredClone(board.players);
    for (const id of ['a', 'b']) s.command(id, 'minigame_ready', { generation: mini.generation });
    f.advance(1); f.advance(11);
    assert.equal(mini.simulation.tick, 0);
    // Simulate a faulty plugin ignoring the match deadline.
    if (broken) mini.simulation.durationSec = 600;
    f.advance(5000);
    assert.equal(mini.simulation.tick, 15);
    assert.deepEqual(board.players, before);
    f.advance(50);
    if (broken) {
      assert.equal(s.snapshot().minigame, null);
      assert.equal(s.board, null);
      assert.deepEqual(board.players, before);
      assert.deepEqual(mini.rewards, []);
    } else {
      assert.equal(mini.phase, 'result');
      assert.equal(mini.simulation.tick, 18);
      assert.equal(mini.rewards.length, 2);
      assert.notDeepEqual(board.players, before);
      const after = structuredClone(board.players);
      f.advance(1); f.advance(1);
      assert.deepEqual(board.players, after);
    }
  }
  assert.equal(log.mock.callCount(), 1);
});

test('C3 加载失败/超时明确终止、旧ready拒绝、保席到期取消', () => {
  for (const mode of ['failed', 'timeout', 'expired']) {
    const f = fixture(), s = f.session;
    s.board.phase = 'round_pending'; s.board.round = 2; s.board.window = null; f.advance(1);
    const generation = s.snapshot().minigame.generation;
    if (mode === 'failed') assert.equal(s.command('a', 'minigame_load_failed', { generation }).ok, true);
    else if (mode === 'timeout') f.advance(90001);
    else { s.disconnect('a'); f.advance(60001); }
    assert.equal(s.board, null); assert.equal(s.snapshot().minigame, null);
    assert.equal(s.command('b', 'minigame_ready', { generation }).ok, false);
  }
});
