export const LANDING_RULES = Object.freeze({
  smallReward: 3,
  largeReward: 10,
  minTrapDamage: 7,
  minMapEventDamage: 5,
  bloodTideRounds: 2,
  wormRounds: 1,
});
const MINIGAME_KEYS = Object.freeze([15, 10, 6, 3]);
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
