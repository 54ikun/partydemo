/** ID 是本局数值席位，不是网络 sessionId。名单必须来自开局时的宿主。 */
export function assertParticipants(expected, actual = expected, practice = false) {
  const remaining = new Set(expected);
  const validCount = practice ? expected.length === 1 : expected.length >= 2 && expected.length <= 8;
  if (!validCount || remaining.size !== expected.length
    || expected.some(id => !Number.isSafeInteger(id) || id < 0)) throw new Error('小游戏参赛人数或玩家 ID 无效');
  for (const id of actual) {
    if (!remaining.delete(id)) throw new Error(`小游戏玩家 ID 重复或未知：${id}`);
  }
  if (remaining.size) throw new Error(`小游戏缺少玩家 ID：${[...remaining].join(',')}`);
}

const byElimination = (a, b) => {
  const aliveA = a.eliminatedAt < 0;
  const aliveB = b.eliminatedAt < 0;
  if (aliveA !== aliveB) return aliveA ? -1 : 1;
  return b.eliminatedAt - a.eliminatedAt;
};

/**
 * survival：存活者并列第 1，其余按淘汰时间越晚越靠前（同时淘汰不并列）。
 * score：按分数降序，同分并列；同分内仍按存活与淘汰时间排列顺序。
 */
export function rankMinigame(entries, scoring, elapsed, participants = entries.map(e => e.playerId), practice = false) {
  assertParticipants(participants, entries.map(e => e.playerId), practice);
  if (!['score', 'survival'].includes(scoring) || !Number.isFinite(elapsed) || elapsed < 0
    || entries.some(e => !Number.isFinite(e.eliminatedAt) || !Number.isFinite(e.score ?? 0))) {
    throw new Error('小游戏计分或时间无效');
  }
  const score = scoring === 'score';
  const byId = new Map(entries.map(e => [e.playerId, e]));
  const sorted = participants.map(id => byId.get(id))
    .sort((a, b) => (score ? (b.score ?? 0) - (a.score ?? 0) : 0) || byElimination(a, b));
  let rank = 1;
  return sorted.map((entry, index) => {
    const previous = sorted[index - 1];
    if (previous) {
      const tied = score ? (previous.score ?? 0) === (entry.score ?? 0) : previous.eliminatedAt < 0 && entry.eliminatedAt < 0;
      if (!tied) rank = index + 1;
    }
    const eliminated = entry.eliminatedAt >= 0;
    return {
      playerId: entry.playerId,
      rank,
      survivedSec: Number((eliminated ? entry.eliminatedAt : elapsed).toFixed(1)),
      eliminated,
      ...(entry.jumps !== undefined ? { jumps: entry.jumps } : {}),
      ...(score ? { score: entry.score ?? 0 } : {}),
    };
  });
}

/** 先核对整份结果，避免在发奖中途才发现坏数据。并列仍保留排名器给出的稳定先后。 */
export function minigameResult(standings, participants, scoring, breakTie) {
  if (scoring !== 'survival' && scoring !== 'score') throw new Error('小游戏计分方式无效');
  assertParticipants(participants, standings.map(s => s.playerId));
  // Survivors with the same rank act in seat order. For eliminations retain the
  // ranker's exact-time order, since survivedSec is rounded for display.
  const sorted = [...standings].sort((a, b) => a.rank - b.rank || Number(a.eliminated) - Number(b.eliminated)
    || (a.eliminated ? b.survivedSec - a.survivedSec : participants.indexOf(a.playerId) - participants.indexOf(b.playerId)));
  sorted.forEach((s, index) => {
    const prev = sorted[index - 1];
    const tied = scoring === 'score' ? prev && s.score === prev.score : !s.eliminated;
    const rank = prev && tied ? prev.rank : index + 1;
    const invalidScore = scoring === 'score' && (!Number.isFinite(s.score) || (prev && s.score > prev.score));
    const invalidSurvival = scoring === 'survival' && prev?.eliminated && (!s.eliminated || s.survivedSec > prev.survivedSec);
    if (s.rank !== rank || invalidScore || invalidSurvival || typeof s.eliminated !== 'boolean'
      || !Number.isFinite(s.survivedSec) || s.survivedSec < 0
      || (s.jumps !== undefined && (!Number.isSafeInteger(s.jumps) || s.jumps < 0))) {
      throw new Error(`小游戏结果无效：${s.playerId}`);
    }
  });
  // Resolve only validated score ties, before generating stats, rewards and action order.
  const ranked = scoring === 'score' && breakTie
    ? sorted.sort((a, b) => a.rank - b.rank || breakTie(a, b)).map((s, i) => ({ ...s, rank: i + 1 }))
    : sorted;
  const stats = ranked.map(s => ({
    playerId: s.playerId, jumps: s.jumps ?? 0, won: s.rank === 1, lost: s.rank === participants.length,
  }));
  return { standings: ranked, stats, order: ranked.map(s => s.playerId) };
}
