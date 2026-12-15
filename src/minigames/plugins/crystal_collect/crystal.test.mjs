import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';
import { discoverMinigames } from '../../../domain/minigame-discovery.mjs';
import { createMinigameRuntime, MINIGAME_STEP, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { createMinigameSettlement } from '../../../domain/minigame-rewards.mjs';
import { createMinigameCoordinator } from '../../../domain/network-minigame.mjs';
import { chaseIntent } from './bot.mjs';
import manifest from './manifest.json' with { type: 'json' };
import rules from './rules.json' with { type: 'json' };
import * as plugin from './simulation.mjs';

const makePlayers = n => Array.from({ length: n }, (_, id) => ({ id, ai: id !== 0 }));
const idle = new Map();

test('星光争夺：Vite 和 Node 自动发现同序，服务端使用清单时长和纯真人席位', async t => {
  const vite = await createServer({ server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true } });
  t.after(() => vite.close());
  const client = await vite.ssrLoadModule('/src/minigames/registry.ts');
  const { entries } = await discoverMinigames();
  const ids = entries.map(e => e.manifest.id);
  assert.deepEqual(ids.slice(0, 3), ['cannon_circle', 'breaking_blocks', manifest.id]);
  for (let n = 2; n <= 8; n++) {
    assert.deepEqual(client.listMinigames(n, 'shared').map(m => m.id), ids);
  }
  await client.preloadMinigames([manifest.id]);
  assert.equal(typeof client.getLoadedMinigame(manifest.id), 'function');
  const options = { players: makePlayers(4), seed: 71 };
  assert.deepEqual(client.getLoadedSimulation(manifest.id).createMinigame(options), plugin.createMinigame(options));
  const server = createMinigameCoordinator({ now: () => 0, random: () => .45, loadingMs: 100 });
  assert.ok(server.begin({ round: 4, generation: 1 }, [{ slot: 0, sessionId: 'a' }, { slot: 1, sessionId: 'b' }]));
  const { simulation } = server.state;
  assert.equal(simulation.id, manifest.id);
  assert.equal(simulation.durationSec, 30);
  assert.ok(simulation.players.every(p => !p.ai));
  server.reset();
});

test('星光争夺：2 至 8 人无图形模拟 1800 帧，AI 输入合法，刷新和结果可复现', () => {
  function run(n, seed) {
    const runtime = createMinigameRuntime({ id: manifest.id, durationSec: 30, players: makePlayers(n), seed }, plugin);
    const s = runtime.state;
    const initial = structuredClone(s.stars);
    const snapshots = [];
    for (let tick = 0; tick < 1800; tick++) {
      if (tick % 60 === 0) {
        const input = chaseIntent(s, s.players[1]);
        assert.ok(Math.hypot(input.moveX, input.moveZ) <= 1.000001);
        assert.equal(input.primaryPressed, false);
        snapshots.push(structuredClone(s.stars));
      }
      assert.equal(runtime.advance(MINIGAME_STEP, idle), 1);
      assert.equal(s.ended, tick === 1799);
    }
    assert.equal(s.elapsed, 30);
    assert.equal(runtime.advance(1, idle), 0);
    assert.equal(s.standings.length, n);
    assert.ok(s.players.every(p => Math.hypot(p.x, p.z) <= rules.playRadius + 1e-9));
    assert.ok(s.players.some(p => p.ai && p.score > 0));
    assert.notDeepEqual(s.stars, initial);
    return { initial, snapshots, ranks: s.standings };
  }
  for (let n = 2; n <= 8; n++) run(n, 39);
  const reference = run(4, 108);
  assert.deepEqual(run(4, 108), reference);
  assert.notDeepEqual(run(4, 109).initial, reference.initial);
  for (const n of [1, 9]) assert.throws(() => plugin.createMinigame({ players: makePlayers(n) }));
});

function fixture(seconds = 5.8) {
  const state = plugin.createMinigame({ players: [{ id: 7 }, { id: 2 }], durationSec: seconds, seed: 108 });
  state.stars = [{ slot: 0, x: 0, z: 0, kind: 2, readyAt: 0 }];
  return state;
}

test('星光争夺：同帧先比距离，等距按初始席位而非数字 ID；只发一次，冷却后重生', () => {
  for (const [distance, scores] of [[.2, [5, 0]], [.1, [0, 5]]]) {
    const s = fixture();
    Object.assign(s.players[0], { x: -.2, z: 0 });
    Object.assign(s.players[1], { x: distance, z: 0 });
    const rng = seededRandom(91);
    plugin.stepMinigame(s, idle, rng);
    assert.equal(s.pickups.length, 1);
    assert.equal(s.pickups[0].playerId, scores[0] ? 7 : 2);
    assert.equal(s.stars[0].readyAt, 1 + rules.respawnTicks);
    for (let i = 0; i < rules.respawnTicks; i++) plugin.stepMinigame(s, idle, rng);
    assert.equal(s.stars[0].readyAt, 0);
    assert.deepEqual(s.players.map(p => p.score), scores);
    assert.ok(Math.hypot(s.stars[0].x, s.stars[0].z) <= rules.playRadius);
  }
});

test('星光争夺：最后一帧拾取计分，同分同奖、顺序唯一，重复结束不发奖', () => {
  const s = fixture(MINIGAME_STEP);
  s.stars = s.players.map(({ x, z }, slot) => ({ x, z, slot, kind: 1, readyAt: 0 }));
  plugin.stepMinigame(s);
  assert.deepEqual(s.standings.map(p => [p.playerId, p.rank, p.score]), [[7, 1, 3], [2, 1, 3]]);
  assert.equal(plugin.stepMinigame(s), false);
  const board = new Map(s.players.map(p => [p.id, { keys: 0, items: [] }]));
  const settle = createMinigameSettlement([...board.keys()], manifest.scoring, seededRandom(14));
  const result = settle(s.standings, id => board.get(id));
  assert.deepEqual(result.order, [7, 2]);
  assert.deepEqual(board.get(7), board.get(2));
  assert.equal(settle(s.standings, id => board.get(id)), null);
  assert.equal(board.get(7).keys, 15);
  assert.equal(board.get(7).items.length, 1);
});

test('星光争夺：快速模式在第 348 帧结束，超时后冻结', () => {
  const s = fixture();
  for (let i = 0; i < 347; i++) plugin.stepMinigame(s);
  assert.equal(s.ended, false);
  plugin.stepMinigame(s);
  assert.equal(s.ended, true);
  const before = structuredClone(s);
  plugin.stepMinigame(s);
  assert.deepEqual(s, before);
});
