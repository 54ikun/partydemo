import { NORMAL_ITEMS } from './board-items.mjs';
import { changeKeys, minigameKeys, telemetry } from './board-rewards.mjs';
import { assertParticipants, minigameResult } from './minigame-ranking.mjs';

export const MINIGAME_ITEM_MIN_RANK = Object.freeze({
  boxing_glove: 2, health_kit: 3, wrecking_ball: 3, rocket_skewer: 1, swap_portal: 1,
  cactus_disguise: 2, key_magnet: 2, star_pouch: 3, spring_boots: 2,
});

// From rank three onwards the whole ordinary item pool is open.
const pools = [1, 2, 3].map(rank => NORMAL_ITEMS.filter(item => MINIGAME_ITEM_MIN_RANK[item] <= rank));

/** Host-only, one closure per round. The plugin never sees the recipients. */
export function createMinigameSettlement(participants, scoring, random, tieBreak) {
  const ids = [...participants];
  assertParticipants(ids);
  let settled = false;
  return (standings, getPlayer) => {
    if (settled) return null;
    const players = new Map(ids.map(id => [id, getPlayer(id)]));
    if (new Set(players.values()).size !== ids.length) throw new Error('小游戏奖励对象重复');
    for (const player of players.values()) {
      if (!Number.isFinite(player?.keys) || !Array.isArray(player.items)) throw new Error('小游戏奖励对象无效');
    }
    const byFinish = (a, b) => {
      const seats = ids.indexOf(a.playerId) - ids.indexOf(b.playerId);
      if (a.finishTick != null || b.finishTick != null) {
        return (a.finishTick ?? Infinity) - (b.finishTick ?? Infinity) || seats;
      }
      const left = players.get(a.playerId), right = players.get(b.playerId);
      return (right.goblets ?? 0) - (left.goblets ?? 0) || right.keys - left.keys || seats;
    };
    const result = minigameResult(standings, ids, scoring, tieBreak === 'finish_then_board' ? byFinish : undefined);
    const lastRank = result.standings.at(-1).rank;
    const items = new Map();
    const rewards = result.standings.map(s => {
      // 并列末名都不领道具；全员并列第一时按冠军处理。
      if ((s.rank === 1 || s.rank !== lastRank) && !items.has(s.rank)) {
        const pool = pools[Math.min(s.rank, pools.length) - 1];
        const item = pool[Math.floor(random() * pool.length)];
        if (!item) throw new Error('小游戏道具抽取失败');
        items.set(s.rank, item);
      }
      return { ...s, keysAwarded: minigameKeys(s.rank, ids.length), itemAwarded: items.get(s.rank) ?? null };
    });

    settled = true;
    for (const reward of rewards) {
      const player = players.get(reward.playerId);
      changeKeys(player, reward.keysAwarded);
      if (reward.itemAwarded) player.items.push(reward.itemAwarded);
    }
    for (const stat of result.stats) {
      const totals = telemetry(players.get(stat.playerId));
      if (stat.won) totals.minigamesWon++;
      if (stat.lost) totals.minigamesLost++;
    }
    return { ...result, rewards };
  };
}
