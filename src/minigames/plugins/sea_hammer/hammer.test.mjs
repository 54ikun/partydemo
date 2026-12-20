import assert from 'node:assert/strict';
import test from 'node:test';
import { createMinigameRuntime, MINIGAME_STEP } from '../../../domain/minigame-simulation.mjs';
import * as rules from './simulation.mjs';
import spec from './arena.json' with { type: 'json' };
import manifest from './manifest.json' with { type: 'json' };

function round(count, bots = false, durationSec = manifest.durationSec) {
  const players = Array.from({ length: count }, (_, i) => ({ id: i + 10, ai: bots && i > 0 }));
  return createMinigameRuntime({ id: 'sea_hammer', practice: count === 1, players, durationSec, seed: 7 }, rules);
}

const action = primary => ({ primary, secondary: false, moveX: 1, moveZ: 0 });

test('1–8 seats stay on distinct piers; jumping at the warning clears every accelerating sweep', () => {
  for (let n = 1; n <= 8; n++) {
    const game = round(n), s = game.state;
    const posts = s.players.map(p => {
      assert.ok(Math.abs(Math.hypot(p.x, p.z) - spec.radius) < 1e-6);
      const post = Math.atan2(p.x, p.z) * 4 / Math.PI;
      assert.ok(Math.abs(post - Math.round(post)) < 1e-6);
      return [p.x, p.z];
    });
    assert.equal(new Set(posts.map(String)).size, n);
    let speed = 0;
    while (!s.ended) {
      const angle = s.angle;
      game.advance(MINIGAME_STEP, new Map(s.players.map(p => [p.id, action(p.warning)])));
      assert.ok(s.angle - angle > speed);
      speed = s.angle - angle;
    }
    assert.deepEqual(s.players.map(p => [p.x, p.z]), posts);
    assert.ok(s.standings.every(p => !p.eliminated && p.rank === 1 && p.jumps >= 77));
    assert.equal(s.tick, 3600);
  }
});

test('double the original 45-second travel and allow 150 ms reactions through the final lap', () => {
  const game = round(1), s = game.state;
  let warningTicks = 0;
  while (!s.ended) {
    warningTicks = s.players[0].warning ? warningTicks + 1 : 0;
    game.advance(MINIGAME_STEP, new Map([[10, action(warningTicks === 10)]]));
    if (s.tick === 45 * 60) {
      const turns = (s.angle - s.start) / (2 * Math.PI);
      assert.ok(Math.abs(turns - 2 * 23.830607) < .00001);
    }
  }
  assert.equal(s.standings[0].survivedSec, 60);
  assert.equal(s.standings[0].eliminated, false);
});

test('a held press never repeats and an early or late jump falls into the sea', () => {
  for (const start of [0, 54, 84]) {
    const game = round(1), s = game.state;
    while (!s.ended) game.advance(MINIGAME_STEP, new Map([[10, action(s.tick >= start)]]));
    assert.equal(s.standings[0].jumps, 1);
    assert.ok(s.standings[0].eliminated && s.standings[0].survivedSec < 1.7);
    assert.equal(game.advance(MINIGAME_STEP, new Map()), 0);
  }
});

test('only the last survivor wins; idle players are eliminated in sweep order', () => {
  const game = round(8), s = game.state;
  const order = [...s.players].sort((a,b) => b.next - a.next).map(p => p.id);
  while (!s.ended) game.advance(MINIGAME_STEP, new Map());
  assert.deepEqual(s.standings.map(p => p.playerId), order);
  assert.equal(s.standings.filter(p => !p.eliminated).length, 1);
  assert.ok(s.elapsed < 6);
});

test('bots and quick match timeout reproduce with the same seed', () => {
  function run() {
    const game = round(8, true, 5.8);
    while (!game.state.ended) game.advance(MINIGAME_STEP, new Map());
    return game.state;
  }
  const s = run();
  assert.equal(s.tick, 348);
  assert.ok(s.players.slice(1).every(p => p.jumpSerial > 0));
  assert.deepEqual(s, run());
});
