import test from 'node:test';
import assert from 'node:assert/strict';
import * as lobby from '../src/domain/lobby-rules.mjs';
import * as compatibleLobby from '../ds/lobby-rules.mjs';
import { resolveDamage } from '../src/domain/board-combat.mjs';
import { LANDING_RULES, healedHp, minigameKeys, pickStatLeaders, rankPlayers, findGobletWinner } from '../src/domain/board-rewards.mjs';

const victim = (overrides = {}) => ({ hp:30, maxHp:30, keys:40, hasCactus:false, ...overrides });
test('大厅兼容入口导出同一组规则', () => {
  assert.equal(compatibleLobby.DEFAULT_RULES, lobby.DEFAULT_RULES);
  assert.equal(compatibleLobby.normalizeRules, lobby.normalizeRules);
});
test('缺省和非对象大厅输入归一化', () => {
  for (const value of [undefined, null, 42, 'mini']) assert.deepEqual(lobby.normalizeRules(value), lobby.DEFAULT_RULES);
});
test('大厅有效边界与枚举保持不变', () => {
  const rules = { mode:'mini', maxPlayers:4, map:'astral', rounds:50, trophies:20, turnSeconds:90, minigames:30, fastWalk:true };
  assert.deepEqual(lobby.normalizeRules(rules), rules);
});
test('大厅拒绝字符串数字、小数、越界和非法枚举', () => {
  assert.deepEqual(lobby.normalizeRules({ mode:'invalid', maxPlayers:'4', map:'bad', rounds:1.5, trophies:21, turnSeconds:1, minigames:0 }), lobby.DEFAULT_RULES);
});
test('大厅归一化不改写原对象', () => {
  const raw = Object.freeze({ rounds:1, unknown:true });
  assert.equal(lobby.normalizeRules(raw).rounds, 1);
  assert.deepEqual(raw, { rounds:1, unknown:true });
});
test('角色外观白名单及旧存档迁移', () => {
  const look = { color:7, hat:3, cape:'starlight' };
  assert.deepEqual(lobby.normalizeLook({ ...look, body:2, goggles:1 }, 2), { ...look, model:'caramel' });
  assert.deepEqual(lobby.normalizeLook({ color:8, hat:4, cape:'invalid' }, 9), { color:1, hat:0, cape:'none', model:'caramel' });
  for (const model of lobby.ORIGINAL_CHARACTER_IDS) {
    const saved = JSON.parse(JSON.stringify({...look, model}));
    assert.deepEqual(compatibleLobby.normalizeLook(saved), saved);
  }
  assert.deepEqual(lobby.normalizeLook({...look, model:'classic'}), {...look, model:'caramel'});
});
test('昵称移除控制字符、裁剪长度与空名回退', () => {
  assert.equal(lobby.cleanName('  船\u0000长\n  '), '船长');
  assert.equal(lobby.cleanName('a'.repeat(20)).length, 16);
  assert.equal(lobby.cleanName(' \n ', '默认'), '默认');
  assert.equal(lobby.cleanName(null), '海盗');
});
test('开局至少两名入座玩家，容量不是满额要求，真人在线且不额外要求准备', () => {
  const human = { bot:false, online:true, ready:false };
  const bot = { bot:true, online:false, ready:false };
  for (const maxPlayers of [4, 8]) {
    const rules = lobby.normalizeRules({ maxPlayers });
    assert.equal(lobby.roomCanStart([], rules), false);
    assert.equal(lobby.roomCanStart([human], rules), false);
    for (const count of [2, 3, maxPlayers]) assert.equal(lobby.roomCanStart([human, ...Array(count-1).fill(bot)], rules), true);
    assert.equal(lobby.roomCanStart([bot, bot], rules), false);
    assert.equal(lobby.roomCanStart([{ ...human, online:false }, bot], rules), false);
    assert.equal(lobby.roomCanStart([human, ...Array(maxPlayers).fill(bot)], rules), false);
    assert.equal(lobby.roomCanStart([{...human,slot:0}, {...human,slot:-1}], rules), false);
    assert.equal(lobby.roomCanStart([{...human,slot:0}, {...bot,slot:3}, {...human,slot:-1,online:false}], rules), true);
  }
  assert.equal(compatibleLobby.roomCanStart, lobby.roomCanStart);
  assert.equal(lobby.normalizeRules({maxPlayers:2}).maxPlayers, 8);
});
test('零和负伤害不消耗仙人掌', () => {
  for (const amount of [0, -3]) assert.deepEqual(resolveDamage(victim({ hasCactus:true }), amount, true), { hp:30, hasCactus:true, blocked:false, damage:0, droppedKeys:0, lethal:false });
});
test('仙人掌抵挡致命伤害且不掉钥匙', () => {
  assert.deepEqual(resolveDamage(victim({ hasCactus:true }), 100, true), { hp:30, hasCactus:false, blocked:true, damage:0, droppedKeys:0, lethal:false });
});
test('非致命伤害按比例四舍五入掉落钥匙', () => {
  const target = Object.freeze(victim());
  assert.deepEqual(resolveDamage(target, 12, true), { hp:18, hasCactus:false, blocked:false, damage:12, droppedKeys:4, lethal:false });
  assert.equal(target.keys, 40);
});
test('掉落下限为2但不超过剩余钥匙', () => {
  assert.equal(resolveDamage(victim(), 1, true).droppedKeys, 2);
  assert.equal(resolveDamage(victim({ keys:1 }), 1, true).droppedKeys, 1);
  assert.equal(resolveDamage(victim({ keys:0 }), 1, true).droppedKeys, 0);
});
test('致命伤害掉落四分之一且保留完整伤害统计', () => {
  assert.deepEqual(resolveDamage(victim({ hp:5 }), 100, true), { hp:0, hasCactus:false, blocked:false, damage:100, droppedKeys:10, lethal:true });
});
test('禁用钥匙掉落不影响伤害和死亡', () => {
  assert.equal(resolveDamage(victim(), 30, false).droppedKeys, 0);
  assert.equal(resolveDamage(victim(), 30, false).lethal, true);
});
test('原版棋盘格奖励与伤害下限，治疗不超上限', () => {
  assert.deepEqual(LANDING_RULES, { smallReward:3, largeReward:10, minTrapDamage:7, minMapEventDamage:5, bloodTideRounds:2, wormRounds:1 });
  assert.equal(healedHp(25, 30, LANDING_RULES.largeReward), 30);
  assert.equal(healedHp(1, 30, 12), 13);
});
test('小游戏奖励阶梯支持超过四人的局', () => {
  assert.deepEqual([1,2,3,4,5,8].map(rank => minigameKeys(rank, 8)), [8,7,6,5,4,1]);
});
test('统计奖项所有并列第一都获奖，包括全零', () => {
  const players = [{ id:0, score:0 }, { id:1, score:0 }];
  assert.deepEqual(pickStatLeaders(players, p => p.score), { winners:[0,1], val:0 });
  assert.deepEqual(pickStatLeaders([...players, { id:2, score:5 }], p => p.score), { winners:[2], val:5 });
});
test('最终排序先圣杯再钥匙，完全相同保持原顺序且不变更输入', () => {
  const players = [{ id:0, goblets:1, keys:100 }, { id:1, goblets:2, keys:1 }, { id:2, goblets:2, keys:10 }, { id:3, goblets:2, keys:10 }];
  assert.deepEqual(rankPlayers(players).map(p => p.id), [2,3,1,0]);
  assert.deepEqual(players.map(p => p.id), [0,1,2,3]);
});
test('圣杯即时胜利使用达到或超过目标的首位玩家', () => {
  const players = [{ id:0, goblets:1 }, { id:1, goblets:3 }, { id:2, goblets:4 }];
  assert.equal(findGobletWinner(players, 3), players[1]);
  assert.equal(findGobletWinner(players, 5), undefined);
});
