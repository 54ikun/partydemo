// 单机棋盘伤害规则；不包含复活选点、动画或联机战斗语义。
export function resolveDamage(target, amount, dropKeys) {
  if (amount <= 0) return { hp: target.hp, hasCactus: target.hasCactus, blocked: false, damage: 0, droppedKeys: 0, lethal: false };
  if (target.hasCactus) return { hp: target.hp, hasCactus: false, blocked: true, damage: 0, droppedKeys: 0, lethal: false };
  const hp = Math.max(0, target.hp - amount);
  const lethal = hp <= 0;
  const ratio = lethal ? 0.25 : Math.min(1, amount / target.maxHp) * 0.22;
  const droppedKeys = dropKeys && target.keys > 0
    ? Math.min(target.keys, Math.max(2, Math.round(target.keys * ratio))) : 0;
  // 保持原玩法：统计计入完整伤害量，而不是剩余生命值。
  return { hp, hasCactus: false, blocked: false, damage: amount, droppedKeys, lethal };
}
