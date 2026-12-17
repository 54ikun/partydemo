import test from 'node:test';
import assert from 'node:assert/strict';
import { createNetworkSession } from '../src/domain/network-session.mjs';
import { settleMatch, telemetry } from '../src/domain/board-rewards.mjs';
import { useItem } from '../src/domain/board-items.mjs';
import { fixtureCatalog } from './fixtures/minigame.mjs';

const map = { nodes: [
  { kind: 1, edges: [[1, 0]], position: [0, 0, 0] },
  { kind: 4, edges: [[2, 0]], position: [1, 0, 0] },
  { kind: 4, edges: [[0, 0]], position: [2, 0, 0] },
] };
function setup(catalog = fixtureCatalog) {
  let clock = 1000;
  const session = createNetworkSession({ maps: { astral: map }, now: () => clock, random: () => 0, recoveryMs: 60,
    diceRules: { minDice: 1, maxDice: 1 }, boardRules: { operationMs: 10, minigame: { catalog, introMs: 1, resultMs: 5, durationSec: 0.05 } } });
  session.join('a', '甲'); session.join('b', '乙');
  session.lobby.rules.rounds = 1; session.lobby.rules.trophies = 20;
  const tick = (ms = 1000) => { clock += ms; session.tick(); };
  const start = () => {
    assert.equal(session.command('a', 'start_board_match', {}).ok, true);
    const generation = session.preparation.generation;
    for (const id of ['a', 'b']) assert.equal(session.command(id, 'board_load_ready', { generation }).ok, true);
    return generation;
  };
  return { session, tick, start };
}

test('C4圣杯即时终局冻结、旧命令拒绝、恢复与终局到期不清他人结果、房主新代次', () => {
  const { session: s, tick, start } = setup();
  s.lobby.rules.mode = 'mini';
  assert.equal(s.command('a', 'start_board_match', {}).ok, false);
  s.lobby.rules.mode = 'board';
  const generation = start();
  s.board.matchRules.trophies = 1;
  s.board.phase = 'chest_choice'; s.board.chestNodeId = 1; s.board.players.a.nodeId = 1;
  s.board.players.a.keys = 40;
  s.board.window.choices = ['buy', 'skip'];
  const old = { windowId: s.board.window.id, choice: 'buy' };
  assert.equal(s.command('a', 'board_choice', old).ok, true);
  const final = structuredClone(s.snapshot().final);
  assert.equal(final.reason, 'goblets'); assert.equal(s.board.phase, 'finished');
  assert.equal(s.snapshot().minigame, null);
  assert.equal(s.command('a', 'board_choice', old).ok, false);
  assert.equal(s.command('a', 'minigame_input', {}).ok, false);
  tick(); assert.deepEqual(s.snapshot().final, final);
  s.disconnect('a'); assert.equal(s.resume('a'), true); assert.deepEqual(s.snapshot().final, final);
  assert.equal(s.command('b', 'match_return_lobby', { generation }).ok, false);
  s.disconnect('a'); tick(61);
  assert.equal(s.lobby.hostSessionId, 'b'); assert.deepEqual(s.snapshot().final, final);
  assert.equal(s.command('b', 'match_return_lobby', { generation: generation - 1 }).ok, false);
  assert.equal(s.command('b', 'match_return_lobby', { generation }).ok, true);
  s.join('a', '甲');
  assert.equal(s.command('b', 'start_board_match', {}).ok, true);
  assert.ok(s.preparation.generation > generation);
  assert.equal(s.command('b', 'board_load_ready', { generation }).ok, false);
  assert.equal(s.snapshot().final, null);
});

test('C4最后轮先小游戏奖励且仅一次，result结束才终局，不处理下一轮污染', () => {
  const { session: s, tick, start } = setup(); start();
  for (let i = 0; i < 40 && !s.snapshot().minigame; i++) tick();
  const mini = s.snapshot().minigame;
  assert.ok(mini); assert.equal(s.board.round, 2);
  for (const id of ['a', 'b']) s.command(id, 'minigame_ready', { generation: mini.generation });
  tick(1); tick(2); tick(100);
  assert.equal(s.snapshot().minigame.phase, 'result'); assert.equal(s.snapshot().final, null);
  const players = structuredClone(s.board.players);
  s.board.players.a.nukeTurns = 2;
  tick(1); assert.deepEqual(s.board.players.b, players.b);
  assert.equal(telemetry(s.board.players.a).minigamesWon, 1);
  tick(6);
  assert.equal(s.snapshot().final.reason, 'rounds'); assert.equal(s.board.players.a.nukeTurns, 2);
  const final = structuredClone(s.snapshot().final); tick(); assert.deepEqual(s.snapshot().final, final);
  assert.equal(telemetry(s.board.players.a).keysGained, telemetry(players.a).keysGained);
  s.leave('a'); assert.deepEqual(s.snapshot().final, final);
  s.disconnect('b'); tick(61);
  assert.equal(Object.keys(s.lobby.players).length, 0); assert.deepEqual(s.snapshot().final, final);
});

test('联机没有适合的小游戏时保留顺序换轮，按回合上限正常结束，不发小游戏奖励', () => {
  for (const catalog of [[], [{ ...fixtureCatalog[0], manifest: { ...fixtureCatalog[0].manifest, minPlayers: 3 } }]]) {
    const { session: s, tick, start } = setup(catalog);
    s.lobby.rules.rounds = 2;
    start();
    const order = [...s.board.order];
    for (let i = 0; i < 80 && !s.snapshot().final; i++) {
      tick();
      assert.equal(s.snapshot().minigame, null);
      assert.deepEqual(s.board.order, order);
      for (const p of Object.values(s.board.players)) {
        assert.equal(telemetry(p).minigamesWon, 0);
        assert.equal(telemetry(p).minigamesLost, 0);
      }
    }
    assert.equal(s.snapshot().final?.reason, 'rounds');
    assert.equal(s.snapshot().final.completedRounds, 2);
    assert.ok(!s.snapshot().final.awards.some(award => award.id === 'most_minigames'));
  }
});

test('C4共享统计实际道具/受伤与同分稳定席位、零值并列奖和mini旧规则', () => {
  const { session: s, start } = setup(); start();
  s.board.players.a.items = ['boxing_glove'];
  useItem(s.board, 'a', 'boxing_glove', 'b', { mapData: map, random: () => 0 });
  assert.equal(telemetry(s.board.players.a).itemsUsed, 1);
  assert.equal(telemetry(s.board.players.a).damageDealt, 30);
  assert.equal(telemetry(s.board.players.b).damageReceived, 30);
  const players = ['a', 'b'].map(id => ({ id, keys: 0, goblets: 0, telemetry: { keysGained: 0, keysLost: 0, damageDealt: 0, damageReceived: 0, minigamesWon: 0, minigamesLost: 0 } }));
  const result = settleMatch(players);
  assert.deepEqual(result.ranked.map(p => p.id), ['a', 'b']);
  assert.deepEqual(result.awards.map(a => a.winnerIds), [['a', 'b'], ['a', 'b']]);
  assert.deepEqual(players.map(p => p.goblets), [2, 2]);
  telemetry(players[1]).minigamesWon = 2;
  const mini = settleMatch(players, 'mini');
  assert.equal(mini.ranked[0].id, 'b'); assert.equal(players[1].goblets, 2);
  assert.deepEqual(mini.awards.find(a => a.id === 'most_minigames').winnerIds, ['b']);
});
