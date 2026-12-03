import test from 'node:test';
import assert from 'node:assert/strict';
import { rankMinigame } from '../src/domain/minigame-ranking.mjs';

test('生存模式：存活者并列第一，其余按淘汰越晚越靠前', () => {
  const result = rankMinigame([
    { playerId:0, eliminatedAt:3.24 },
    { playerId:1, eliminatedAt:-1 },
    { playerId:2, eliminatedAt:7.5 },
    { playerId:3, eliminatedAt:-1 },
  ], 'survival', 14);
  assert.deepEqual(result.map(r => [r.playerId, r.rank, r.survivedSec, r.eliminated]), [
    [1, 1, 14, false], [3, 1, 14, false], [2, 3, 7.5, true], [0, 4, 3.2, true],
  ]);
  assert.equal('score' in result[0], false);
});

test('生存模式：同时淘汰不并列', () => {
  const result = rankMinigame([{ playerId:0, eliminatedAt:2 }, { playerId:1, eliminatedAt:2 }], 'survival', 5);
  assert.deepEqual(result.map(r => r.rank), [1, 2]);
});

test('得分模式：分数降序，同分并列，缺省分数按 0', () => {
  const result = rankMinigame([
    { playerId:0, eliminatedAt:-1, score:4 },
    { playerId:1, eliminatedAt:-1, score:9 },
    { playerId:2, eliminatedAt:-1, score:4 },
    { playerId:3, eliminatedAt:-1 },
  ], 'score', 20);
  assert.deepEqual(result.map(r => [r.playerId, r.rank, r.score]), [[1, 1, 9], [0, 2, 4], [2, 2, 4], [3, 4, 0]]);
});
