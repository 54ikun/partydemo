import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { discoverMinigames } from '../src/domain/minigame-discovery.mjs';
import { createMinigameRuntime, MINIGAME_STEP, seededRandom } from '../src/domain/minigame-simulation.mjs';
import { createMinigameSettlement } from '../src/domain/minigame-rewards.mjs';

// Recorded against the phase 04 simulation, before splitting the two plugins.
// Results: player, rank, seconds, eliminated, jumps, keys, item. Ignore unused arena data.
const baselines = [
  {
    id: 'cannon_circle', durationSec: 14,
    frames: {
      1: '0d97a496ca71a7e2',
      15: '72ee566be0c2da87',
      60: '753e4ca0eb559806',
      120: '20f43144f435d65f',
      240: 'de95ab87bbf09a4b',
      348: '6aaa6522f9a9978e',
      600: '9ee198c6c4509163',
      840: '18b81fcb69b16dad',
    },
    order: [1, 2, 3, 0],
    results: [
      [1, 1, 14, false, 3, 15, 'swap_portal'],
      [2, 1, 14, false, 2, 15, 'swap_portal'],
      [3, 1, 14, false, 4, 15, 'swap_portal'],
      [0, 4, 9.7, true, 16, 3, null],
    ],
  },
  {
    id: 'cannon_circle', durationSec: 5.8,
    frames: {
      1: '0d97a496ca71a7e2',
      15: '72ee566be0c2da87',
      60: '753e4ca0eb559806',
      120: '20f43144f435d65f',
      240: 'de95ab87bbf09a4b',
      348: '6aaa6522f9a9978e',
    },
    order: [0, 1, 2, 3],
    results: [
      [0, 1, 5.8, false, 10, 15, 'swap_portal'],
      [1, 1, 5.8, false, 0, 15, 'swap_portal'],
      [2, 1, 5.8, false, 0, 15, 'swap_portal'],
      [3, 1, 5.8, false, 0, 15, 'swap_portal'],
    ],
  },
  {
    id: 'breaking_blocks', durationSec: 14,
    frames: {
      1: 'c8615606a58d751c',
      15: '5493fed3d203752f',
      60: '95944356443a8dd7',
      120: '5035ca9972286a0a',
      240: '93c4e3ebc4f864ec',
      348: 'e686a9e84eb756a4',
      600: '0ad57c8e361a7af4',
      840: '43933b91d8f0f961',
    },
    order: [1, 2, 3, 0],
    results: [
      [1, 1, 14, false, 0, 15, 'swap_portal'],
      [2, 1, 14, false, 0, 15, 'swap_portal'],
      [3, 1, 14, false, 0, 15, 'swap_portal'],
      [0, 4, 2.2, true, 2, 3, null],
    ],
  },
  {
    id: 'breaking_blocks', durationSec: 5.8,
    frames: {
      1: 'c8615606a58d751c',
      15: '5493fed3d203752f',
      60: '95944356443a8dd7',
      120: '5035ca9972286a0a',
      240: '93c4e3ebc4f864ec',
      348: 'e686a9e84eb756a4',
    },
    order: [1, 2, 3, 0],
    results: [
      [1, 1, 5.8, false, 0, 15, 'swap_portal'],
      [2, 1, 5.8, false, 0, 15, 'swap_portal'],
      [3, 1, 5.8, false, 0, 15, 'swap_portal'],
      [0, 4, 2.2, true, 2, 3, null],
    ],
  },
];

const seed = 731;
const players = [0, 1, 2, 3].map(id => ({ id, ai: id !== 0 }));

function reference(id, rules, durationSec) {
  const runtime = createMinigameRuntime({ id, players, seed, durationSec }, rules);
  const s = runtime.state;
  const frames = {};
  while (!s.ended) {
    const tick = s.tick + 1;
    const input = {
      moveX: tick % 100 < 16 ? .6 : 0, moveZ: tick % 100 > 80 ? -.4 : 0,
      primary: tick % 75 === 4 || tick % 75 === 15, secondary: false,
    };
    runtime.advance(MINIGAME_STEP, new Map([[0, input]]));
    if ([1, 15, 60, 120, 240, 348, 600].includes(tick) || s.ended) {
      const runners = s.players.map(p => [
        p.x, p.y, p.z, p.vx, p.vy, p.vz, p.alive, p.eliminatedAt, p.grounded, p.lastGroundedTick, p.jumpsUsed, p.jumpSerial,
      ]);
      const arena = id === 'cannon_circle' ? [s.serial, s.balls] : s.blocks;
      const json = JSON.stringify([tick, s.waveTimer, runners, arena], (_, n) =>
        typeof n === 'number' ? Number(n.toFixed(7)) : n);
      frames[tick] = createHash('sha256').update(json).digest('hex').slice(0, 16);
    }
  }
  const roster = players.map(() => ({ keys: 0, items: [] }));
  const settle = createMinigameSettlement(players.map(p => p.id), 'survival', seededRandom(97));
  const result = settle(s.standings, id => roster[id]);
  return {
    frames, order: result.order,
    results: result.rewards.map(s => [s.playerId, s.rank, s.survivedSec, s.eliminated, s.jumps, s.keysAwarded, s.itemAwarded]),
  };
}

const { entries } = await discoverMinigames();
for (const { id, durationSec, ...expected } of baselines) {
  test(`阶段05 ${id} ${durationSec}s：迁移前关键帧、胜负、奖励和下轮顺序`, () => {
    const entry = entries.find(e => e.manifest.id === id);
    assert.ok(entry);
    assert.equal(entry.manifest.durationSec, 14);
    assert.deepEqual(reference(id, entry.simulation, durationSec), expected);
  });
}
