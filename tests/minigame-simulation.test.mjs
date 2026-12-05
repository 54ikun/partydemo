import test from 'node:test';
import assert from 'node:assert/strict';
import { createMinigame, stepMinigame, seededRandom, validIntent } from '../src/domain/minigame-simulation.mjs';
import { rankMinigame } from '../src/domain/minigame-ranking.mjs';
import { createNetworkSession } from '../src/domain/network-session.mjs';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as simulation from '../src/domain/minigame-simulation.mjs';

test('C3 实际单机driver固定步长复用核心，网络driver绝不本地结算', () => {
  const source = readFileSync(new URL('../src/minigames/kit/simulation.ts', import.meta.url), 'utf8');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, require: () => simulation, Map, Set });
  for (const id of simulation.MINIGAME_IDS) {
    let result;
    const ctx = { players: [{ id: 0, control: 'local' }, { id: 1, control: 'ai' }], durationSec: 0.5, random: seededRandom(9), eliminate() {}, sfx() {}, finish(s) { result = s; } };
    const driver = exports.simulationDriver(ctx, id);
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
  const cannon = createMinigame({ id: 'cannon_circle', players: [{ id: 0 }, { id: 1 }] });
  const a = cannon.players[0], b = cannon.players[1];
  b.x = a.x; b.z = a.z; b.y = 1.2;
  cannon.balls.push({ id: 1, x: a.x, y: 0.55, z: a.z, vx: 0, vz: 0, life: 2 });
  stepMinigame(cannon); assert.equal(a.alive, false); assert.equal(b.alive, true); assert.equal(cannon.standings[0].playerId, 1);
  const blocks = createMinigame({ id: 'breaking_blocks', players: [{ id: 0 }, { id: 1 }] });
  for (const block of blocks.blocks) { block.state = 'fallen'; block.timer = 2.4; }
  for (const p of blocks.players) p.y = -2.19;
  blocks.players[0].vy = -2; blocks.players[1].vy = -2;
  stepMinigame(blocks); assert.equal(blocks.ended, true); assert.ok(blocks.players.every(p => !p.alive));
  assert.deepEqual(blocks.standings.map(s => s.rank), [1, 2]);
  assert.deepEqual(rankMinigame([{ playerId: 0, score: 5, eliminatedAt: -1 }, { playerId: 1, score: 5, eliminatedAt: -1 }], 'score', 1).map(s => s.rank), [1, 1]);
  assert.deepEqual(rankMinigame([{ playerId: 0, eliminatedAt: -1 }, { playerId: 1, eliminatedAt: -1 }], 'survival', 1).map(s => s.rank), [1, 1]);
  assert.equal(validIntent({ moveX: NaN, moveZ: 0, primary: false, secondary: false }), false);
});

const map = JSON.parse(readFileSync(new URL('../src/domain/maps/pirate.json', import.meta.url)));
function fixture() {
  let clock = 1000;
  const session = createNetworkSession({ maps: { pirate: map }, now: () => clock, random: seededRandom(11), boardRules: { minigame: { introMs: 10, resultMs: 10, durationSec: 0.3 } } });
  session.join('a', '甲'); session.join('b', '乙');
  assert.equal(session.command('a', 'start_board_minigames', {}).ok, true);
  const generation = session.preparation.generation;
  session.command('a', 'board_load_ready', { generation }); session.command('b', 'board_load_ready', { generation });
  return { session, advance(ms) { clock += ms; return session.tick(); } };
}
test('C3 输入非法/越权/过期/旧代次、断线清输入、结果奖励一次及返回棋盘', () => {
  const f = fixture(), s = f.session;
  s.board.phase = 'round_pending'; s.board.round = 2; s.board.window = null;
  f.advance(1);
  const mini = s.snapshot().minigame, generation = mini.generation;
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
  f.advance(110); assert.equal(mini.phase, 'result');
  const players = structuredClone(s.board.players); f.advance(1); assert.deepEqual(s.board.players, players);
  assert.equal(send('a').ok, false);
  f.advance(11); assert.equal(s.snapshot().minigame, null); assert.equal(s.board.phase, 'await_roll'); assert.ok(s.board.window);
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
