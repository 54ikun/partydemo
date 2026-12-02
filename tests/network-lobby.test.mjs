import test from 'node:test';
import assert from 'node:assert/strict';
import { createLobby, joinLobby, leaveLobby, applyLobbyCommand } from '../src/domain/network-lobby.mjs';

const command = (state, type, payload, id = 'host') => applyLobbyCommand(state, id, type, payload);
function room() {
  const state = createLobby();
  assert.deepEqual(joinLobby(state, 'host', ' 船\u0000长 '), { ok:true });
  return state;
}
function rejected(state, action, error) {
  const before = structuredClone(state);
  assert.deepEqual(action(), { ok:false, error });
  assert.deepEqual(state, before);
}

test('新房间独立、默认八席，加入建立服务端玩家与房主', () => {
  const state = room();
  assert.equal(state.rules.maxPlayers, 8);
  assert.equal(state.hostSessionId, 'host');
  assert.equal(state.revision, 1);
  assert.deepEqual(state.players.host, {
    uid:'host', sessionId:'host', name:'船长', slot:0, bot:false, difficulty:1,
    look:{ color:0, hat:0, cape:'none', model:'googley' },
    ready:false, online:true, hp:100, keys:0, goblets:0, nodeId:0,
  });
  state.rules.rounds = 1;
  assert.equal(createLobby().rules.rounds, 25);
});

test('满房包括站立成员，重复加入和非法标识不修改状态', () => {
  const state = room();
  rejected(state, () => joinLobby(state, 'host', '重复'), 'PLAYER_EXISTS');
  for (const id of ['', null, 1, 'x\n']) rejected(state, () => joinLobby(state, id, '名字'), 'INVALID_ID');
  for (let i = 1; i < 8; i++) assert.deepEqual(joinLobby(state, `p${i}`, null), { ok:true });
  assert.equal(new Set(Object.values(state.players).map(player => player.slot)).size, 8);
  rejected(state, () => joinLobby(state, 'ninth', '九'), 'LOBBY_FULL');
  command(state, 'lobby_sit', { slot:-1 });
  rejected(state, () => joinLobby(state, 'ninth', '九'), 'LOBBY_FULL');
  rejected(state, () => command(state, 'lobby_bot', { action:'add' }), 'LOBBY_FULL');
});

test('普通和原型名称标识都安全存储为自有玩家', () => {
  const state = createLobby();
  for (const id of ['__proto__', 'constructor', 'toString']) assert.deepEqual(joinLobby(state, id, id), { ok:true });
  assert.equal(Object.getPrototypeOf(state.players), Object.prototype);
  assert.equal(Object.keys(state.players).length, 3);
  assert.equal(state.players.__proto__.sessionId, '__proto__');
  assert.deepEqual(leaveLobby(state, '__proto__'), { ok:true });
  assert.equal(state.hostSessionId, 'constructor');
});

test('房主限制、身份校验和未知命令均不改变状态', () => {
  const state = room();
  joinLobby(state, 'guest', '客人');
  for (const [type, payload] of [
    ['lobby_rules', { rounds:2 }], ['lobby_bot', { action:'add' }],
    ['lobby_bot', { action:'remove', slot:0 }], ['lobby_bot', { action:'difficulty', slot:0, difficulty:2 }],
  ]) rejected(state, () => command(state, type, payload, 'guest'), 'HOST_ONLY');
  rejected(state, () => command(state, 'toggle_ready', undefined, 'missing'), 'PLAYER_NOT_FOUND');
  rejected(state, () => command(state, 'roll_dice'), 'UNKNOWN_COMMAND');
  assert.deepEqual(command(state, 'toggle_ready'), { ok:true });
  assert.equal(state.players.host.ready, true);
});

test('畸形命令载荷、规则和席位被原子拒绝', () => {
  const state = room();
  for (const payload of [null, [], 1, 'x']) {
    for (const type of ['lobby_rules', 'lobby_sit', 'lobby_bot', 'lobby_profile', 'lobby_chat', 'toggle_ready']) {
      rejected(state, () => command(state, type, payload), 'INVALID_PAYLOAD');
    }
  }
  for (const payload of [{ maxPlayers:9 }, { maxPlayers:'4' }, { rounds:NaN }, { mode:'bad' }, { unknown:1 }]) {
    rejected(state, () => command(state, 'lobby_rules', payload), 'INVALID_RULES');
  }
  for (const slot of [undefined, '1', 1.5, -2, 8, Infinity]) {
    rejected(state, () => command(state, 'lobby_sit', { slot }), 'INVALID_SLOT');
  }
});

test('坐席互斥，站立不冲突，换位清除准备，同席不增加版本', () => {
  const state = room();
  joinLobby(state, 'guest', '客人');
  rejected(state, () => command(state, 'lobby_sit', { slot:1 }), 'SLOT_OCCUPIED');
  command(state, 'toggle_ready');
  command(state, 'lobby_sit', { slot:-1 });
  assert.equal(state.players.host.ready, false);
  command(state, 'lobby_sit', { slot:-1 }, 'guest');
  assert.equal(state.players.guest.slot, -1);
  command(state, 'lobby_sit', { slot:3 });
  const revision = state.revision;
  command(state, 'lobby_sit', { slot:3 });
  assert.equal(state.revision, revision);
});

test('规则支持局部更新，拒绝截断占用高席或超过新人数上限', () => {
  const state = room();
  command(state, 'lobby_sit', { slot:7 });
  rejected(state, () => command(state, 'lobby_rules', { maxPlayers:4 }), 'OCCUPIED_SLOTS');
  command(state, 'lobby_sit', { slot:0 });
  for (let i = 1; i < 5; i++) joinLobby(state, `p${i}`, '玩家');
  command(state, 'lobby_sit', { slot:-1 }, 'p4');
  rejected(state, () => command(state, 'lobby_rules', { maxPlayers:4 }), 'OCCUPIED_SLOTS');
  leaveLobby(state, 'p4');
  assert.deepEqual(command(state, 'lobby_rules', { maxPlayers:4, rounds:3 }), { ok:true });
  assert.equal(state.rules.rounds, 3);
  assert.equal(state.rules.trophies, 5);
  const revision = state.revision;
  command(state, 'lobby_rules', { rounds:3 });
  assert.equal(state.revision, revision);
});

test('机器人由核心生成身份，权限、难度、目标类型和移除受限', () => {
  const state = room();
  command(state, 'lobby_bot', { action:'add', id:'host', hp:999 });
  const bot = Object.values(state.players).find(player => player.bot);
  assert.notEqual(bot.sessionId, 'host');
  assert.equal(bot.hp, 100);
  rejected(state, () => command(state, 'toggle_ready', undefined, bot.sessionId), 'PLAYER_NOT_FOUND');
  rejected(state, () => leaveLobby(state, bot.sessionId), 'PLAYER_NOT_FOUND');
  rejected(state, () => command(state, 'lobby_bot', { action:'difficulty', slot:bot.slot, difficulty:'2' }), 'INVALID_DIFFICULTY');
  assert.deepEqual(command(state, 'lobby_bot', { action:'difficulty', slot:bot.slot, difficulty:2 }), { ok:true });
  assert.equal(bot.difficulty, 2);
  rejected(state, () => command(state, 'lobby_bot', { action:'remove', slot:0 }), 'BOT_NOT_FOUND');
  rejected(state, () => command(state, 'lobby_bot', { action:'unknown' }), 'INVALID_BOT_ACTION');
  assert.deepEqual(command(state, 'lobby_bot', { action:'remove', slot:bot.slot }), { ok:true });
  assert.equal(Object.keys(state.players).length, 1);
});

test('资料只可修改自己或房主机器人，不能改写权威属性', () => {
  const state = room();
  joinLobby(state, 'guest', '客人');
  command(state, 'lobby_bot', { action:'add' });
  rejected(state, () => command(state, 'lobby_profile', { slot:1, name:'冒名' }), 'PROFILE_FORBIDDEN');
  rejected(state, () => command(state, 'lobby_profile', { slot:0, name:'冒名' }, 'guest'), 'PROFILE_FORBIDDEN');
  rejected(state, () => command(state, 'lobby_profile', { slot:2, name:'冒名' }, 'guest'), 'PROFILE_FORBIDDEN');
  assert.deepEqual(command(state, 'lobby_profile', { name:' 新\n名字 ', look:{ hat:3 }, hp:999, bot:true }), { ok:true });
  assert.equal(state.players.host.name, '新名字');
  assert.equal(state.players.host.look.hat, 3);
  assert.equal(state.players.host.hp, 100);
  assert.equal(state.players.host.bot, false);
  command(state, 'lobby_profile', { slot:2, name:'机器人', look:{ model:'goggles' } });
  assert.equal(Object.values(state.players).find(player => player.bot).name, '机器人');
  for (const look of [null, [], { color:8 }, { hat:'1' }, { cape:'bad' }, { model:'bad' }, { unknown:1 }]) {
    rejected(state, () => command(state, 'lobby_profile', { name:'不应写入', look }), 'INVALID_LOOK');
  }
  rejected(state, () => command(state, 'lobby_profile', { name:42 }), 'INVALID_PROFILE');
  rejected(state, () => command(state, 'lobby_profile', {}), 'INVALID_PROFILE');
});

test('聊天清理控制字符、截断一百六十字并仅保留最近五十条', () => {
  const state = room();
  rejected(state, () => command(state, 'lobby_chat', { text:' \n\u0000 ' }), 'EMPTY_CHAT');
  rejected(state, () => command(state, 'lobby_chat', { text:42 }), 'INVALID_CHAT');
  command(state, 'lobby_chat', { text:' \u0000你好\n世界\u007f ', name:'伪造' });
  assert.deepEqual(state.chat[0], { name:'船长', text:'你好世界' });
  command(state, 'lobby_chat', { text:'海'.repeat(170) });
  assert.equal(state.chat[1].text.length, 160);
  for (let i = 0; i < 51; i++) command(state, 'lobby_chat', { text:`消息${i}` });
  assert.equal(state.chat.length, 50);
  assert.equal(state.chat[0].text, '消息1');
  assert.equal(state.chat[49].text, '消息50');
});

test('离开房主迁移给真人，末位真人离开清空房主，新加入可接管', () => {
  const state = room();
  command(state, 'lobby_bot', { action:'add' });
  joinLobby(state, 'guest', '客人');
  assert.deepEqual(leaveLobby(state, 'host'), { ok:true });
  assert.equal(state.hostSessionId, 'guest');
  assert.deepEqual(command(state, 'lobby_rules', { rounds:2 }, 'guest'), { ok:true });
  rejected(state, () => leaveLobby(state, 'host'), 'PLAYER_NOT_FOUND');
  leaveLobby(state, 'guest');
  assert.equal(state.hostSessionId, '');
  joinLobby(state, 'new', '新房主');
  assert.equal(state.hostSessionId, 'new');
});

test('开局总是明确失败，不伪造对局、不改变版本', () => {
  const state = room();
  joinLobby(state, 'guest', '客人');
  for (const id of ['host', 'guest']) {
    rejected(state, () => command(state, 'start_match', undefined, id), 'MATCH_NOT_IMPLEMENTED');
  }
  assert.equal('phase' in state, false);
});
