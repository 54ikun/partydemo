export const LANDING_RULES = Object.freeze({
  smallReward: 3,
  largeReward: 10,
  minTrapDamage: 7,
  minMapEventDamage: 5,
  bloodTideRounds: 2,
  wormRounds: 1,
});
const MINIGAME_KEYS = Object.freeze([15, 10, 6, 3]);
export function telemetry(player) {
  return player.telemetry ??= { keysGained: 0, keysLost: 0, damageDealt: 0, damageReceived: 0, minigamesWon: 0, minigamesLost: 0, stepsWalked: 0, itemsUsed: 0 };
}
export function changeKeys(player, amount) {
  player.keys += amount;
  telemetry(player)[amount >= 0 ? 'keysGained' : 'keysLost'] += Math.abs(amount);
}
export function settleMatch(players, mode = 'board') {
  if (mode === 'mini') for (const p of players) p.goblets = telemetry(p).minigamesWon;
  const awards = [
    ['most_damage', '拳王争霸奖', '造成总伤害最高 (+1 圣杯)', 'damageDealt'],
    ['most_keys', '宝藏大亨奖', '累计获得钥匙最多 (+1 圣杯)', 'keysGained'],
    ['most_minigames', '竞技之星奖', '迷你游戏胜场最多 (+1 圣杯)', 'minigamesWon'],
  ].map(([id, title, desc, field]) => {
    const leaders = pickStatLeaders(players, p => telemetry(p)[field]);
    return { id, title, desc, winnerIds: leaders.winners, statValue: leaders.val };
  });
  if (mode !== 'mini') for (const award of awards) for (const id of award.winnerIds) players.find(p => p.id === id).goblets++;
  return { awards, ranked: rankPlayers(players) };
}
export function healedHp(hp, maxHp, amount) {
  return Math.min(maxHp, hp + amount);
}
export function minigameKeys(rank) {
  return MINIGAME_KEYS[Math.min(MINIGAME_KEYS.length - 1, rank - 1)] ?? 3;
}
export function pickStatLeaders(players, getter) {
  let best = -1;
  let winners = [];
  for (const player of players) {
    const value = getter(player);
    if (value > best) { best = value; winners = [player.id]; }
    else if (value === best) winners.push(player.id);
  }
  return { winners, val: best };
}
export function rankPlayers(players) {
  return [...players].sort((a, b) => b.goblets - a.goblets || b.keys - a.keys);
}
export function findGobletWinner(players, targetGoblets) {
  return players.find(player => player.goblets >= targetGoblets);
}
