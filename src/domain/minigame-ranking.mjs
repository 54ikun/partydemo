/** 小游戏名次。只依赖输入数据，客户端宿主与将来的服务端共用。 */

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
export function rankMinigame(entries, scoring, elapsed) {
  const score = scoring === 'score';
  const sorted = [...entries].sort((a, b) => (score ? (b.score ?? 0) - (a.score ?? 0) : 0) || byElimination(a, b));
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
      ...(score ? { score: entry.score ?? 0 } : {}),
    };
  });
}
