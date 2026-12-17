import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { Client } from '@colyseus/sdk';
import { startStandaloneServer } from '../ds/standalone.mjs';
import { fixtureCatalog } from './fixtures/minigame.mjs';

test('C4定向真实WebSocket：短比赛完整终局、恢复同结果及房主返回新代次', { timeout: 15000 }, async () => {
  let clock = 1000;
  const port = await freePort();
  const instance = await startStandaloneServer({ port, now: () => clock, boardRules: { operationMs: 100, minigame: { catalog: fixtureCatalog, introMs: 1, resultMs: 5, durationSec: 0.05 } } });
  const rooms = [];
  try {
    const client = new Client(`http://127.0.0.1:${port}`);
    let a = await client.create('party', { protocolVersion: 1 }); rooms.push(a);
    a.reconnection.enabled = false; a.onMessage('snapshot', () => {});
    const credential = await identity(a);
    const b = await client.joinById(a.roomId, { protocolVersion: 1 }); rooms.push(b);
    b.reconnection.enabled = false; b.onMessage('identity', () => {});
    const receive = inbox(b, 'snapshot');
    const authority = (await import('@colyseus/core')).matchMaker.getLocalRoomById(a.roomId);
    let seqA = 0, seqB = 0, resultsA = inbox(a, 'command_result');
    const resultsB = inbox(b, 'command_result');
    const command = async (room, type, payload) => {
      const sequence = room === a ? ++seqA : ++seqB;
      room.send('command', { protocolVersion: 1, sequence, type, payload });
      return (room === a ? resultsA : resultsB)(r => r.sequence === sequence);
    };
    // 仅服务端测试配置缩短比赛，不提供网络跳轮或发奖接口。
    authority.session.lobby.rules.rounds = 1;
    authority.session.lobby.rules.trophies = 20;
    assert.equal((await command(b, 'start_board_match', {})).ok, false);
    assert.equal((await command(a, 'start_board_match', {})).ok, true);
    const generation = authority.session.preparation.generation;
    await command(a, 'board_load_ready', { generation }); await command(b, 'board_load_ready', { generation });
    const tick = ms => { clock += ms; authority.session.tick(); authority.broadcastSnapshot(); };
    for (let i = 0; i < 300 && !authority.snapshot().minigame; i++) tick(1000);
    const mini = authority.snapshot().minigame;
    assert.ok(mini);
    await command(a, 'minigame_ready', { generation: mini.generation });
    await command(b, 'minigame_ready', { generation: mini.generation });
    tick(1); tick(2); tick(100); tick(6);
    const final = structuredClone(authority.snapshot().final);
    assert.equal(final.reason, 'rounds'); assert.equal(final.standings.length, 2);
    const remote = await receive(s => s.final?.generation === generation);
    assert.deepEqual(remote.final, final);
    assert.equal((await command(a, 'roll_dice', { windowId: `${generation}:1` })).ok, false);
    a.connection.transport.ws.close();
    await receive(s => s.players[credential.playerId]?.online === false);
    a = await client.joinById(a.roomId, { protocolVersion: 1, recoveryToken: credential.recoveryToken }); rooms.push(a);
    a.reconnection.enabled = false; a.onMessage('identity', () => {}); a.onMessage('snapshot', () => {});
    seqA = 0; resultsA = inbox(a, 'command_result');
    const restored = await receive(s => s.players[credential.playerId]?.online && s.final);
    assert.deepEqual(restored.final, final);
    assert.equal((await command(b, 'match_return_lobby', { generation })).ok, false);
    assert.equal((await command(a, 'match_return_lobby', { generation })).ok, true);
    assert.equal(authority.snapshot().final, null);
    assert.equal((await command(a, 'start_board_match', {})).ok, true);
    assert.ok(authority.session.preparation.generation > generation);
    assert.equal((await command(b, 'board_load_ready', { generation })).ok, false);
  } finally {
    await Promise.all(rooms.filter(room => room.connection?.isOpen).map(room => room.leave().catch(() => {})));
    await instance.close();
  }
});

test('C3定向真实WebSocket：两款完整棋盘轮转、输入与恢复、奖励回圈', { timeout: 20000 }, async () => {
  let clock = 1000;
  const port = await freePort();
  const instance = await startStandaloneServer({ port, now: () => clock, boardRules: { operationMs: 100, minigame: { catalog: fixtureCatalog, introMs: 10, resultMs: 10, durationSec: 0.4 } } });
  const rooms = [];
  try {
    const client = new Client(`http://127.0.0.1:${port}`);
    let a = await client.create('party', { protocolVersion: 1 }); rooms.push(a);
    a.reconnection.enabled = false; a.onMessage('snapshot', () => {});
    const credential = await identity(a);
    const b = await client.joinById(a.roomId, { protocolVersion: 1 }); rooms.push(b);
    b.reconnection.enabled = false; b.onMessage('identity', () => {});
    const receive = inbox(b, 'snapshot');
    const authority = (await import('@colyseus/core')).matchMaker.getLocalRoomById(a.roomId);
    let seqA = 0, seqB = 0, resultsA = inbox(a, 'command_result');
    const resultsB = inbox(b, 'command_result');
    const command = async (room, type, payload) => {
      const sequence = room === a ? ++seqA : ++seqB;
      room.send('command', { protocolVersion: 1, sequence, type, payload });
      return (room === a ? resultsA : resultsB)(r => r.sequence === sequence);
    };
    assert.equal((await command(b, 'start_board_minigames', {})).ok, false);
    assert.equal((await command(a, 'start_board_minigames', {})).ok, true);
    const generation = authority.session.preparation.generation;
    await command(a, 'board_load_ready', { generation }); await command(b, 'board_load_ready', { generation });
    async function tick(ms) { clock += ms; authority.session.tick(); authority.broadcastSnapshot(); }
    for (const { manifest: { id: game } } of fixtureCatalog) {
      // 真实地图轮转，服务端短窗口自动选择；不通过网络暴露跳轮或发奖励命令。
      for (let i = 0; i < 300 && !authority.snapshot().minigame; i++) await tick(1000);
      let mini = authority.snapshot().minigame;
      assert.ok(mini); assert.equal(mini.simulation.id, game);
      const mg = mini.generation;
      assert.equal((await command(a, 'minigame_ready', { generation: 'old' })).ok, false);
      await command(a, 'minigame_ready', { generation: mg }); await command(b, 'minigame_ready', { generation: mg });
      await tick(1); await tick(11);
      const input = { generation: mg, tick: 0, intent: { moveX: 1, moveZ: 0, primary: false, secondary: false } };
      assert.equal((await command(b, 'minigame_input', { ...input, playerId: credential.playerId })).ok, false);
      assert.equal((await command(a, 'minigame_input', input)).ok, true);
      a.send('command', { protocolVersion: 1, sequence: seqA, type: 'minigame_input', payload: input });
      assert.equal((await resultsA(r => r.sequence === seqA && r.error === 'STALE_SEQUENCE')).ok, false);
      const beforeX = authority.snapshot().minigame.simulation.players[0].x;
      if (game === fixtureCatalog[0].manifest.id) {
        a.connection.transport.ws.close();
        await receive(s => s.players[credential.playerId]?.online === false);
        await tick(100);
        assert.equal(authority.snapshot().minigame.simulation.players[0].x, beforeX);
        a = await client.joinById(a.roomId, { protocolVersion: 1, recoveryToken: credential.recoveryToken }); rooms.push(a);
        a.reconnection.enabled = false; a.onMessage('identity', () => {}); a.onMessage('snapshot', () => {});
        seqA = 0; resultsA = inbox(a, 'command_result');
        const restored = await receive(s => s.players[credential.playerId]?.online && s.minigame?.simulation.tick >= 6);
        assert.equal(restored.minigame.simulation.players[0].x, beforeX);
      }
      for (let i = 0; i < 8 && authority.snapshot().minigame.phase === 'playing'; i++) await tick(100);
      mini = authority.snapshot().minigame;
      assert.equal(mini.phase, 'result'); assert.equal(mini.rewards.length, 2);
      const players = structuredClone(authority.session.board.players);
      await tick(1); assert.deepEqual(authority.session.board.players, players);
      assert.equal((await command(b, 'minigame_input', input)).ok, false);
      await tick(11);
      assert.equal(authority.snapshot().minigame, null); assert.equal(authority.session.board.phase, 'await_roll');
      assert.ok(authority.session.board.window);
      await receive(s => s.minigame?.generation === mg && s.minigame.phase === 'result');
    }
  } finally {
    await Promise.all(rooms.filter(room => room.connection?.isOpen).map(room => room.leave().catch(() => {})));
    await instance.close();
  }
});

async function freePort() {
  const socket = createServer();
  await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}
function identity(room) {
  const receive = inbox(room, 'identity');
  room.send('request_snapshot');
  return receive(value => typeof value.recoveryToken === 'string');
}
function inbox(room, type) {
  const values = [];
  const waiters = [];
  room.onMessage(type, value => {
    values.push(value);
    for (const waiter of [...waiters]) if (waiter.predicate(value)) waiter.resolve(value);
  });
  return predicate => {
    const existing = values.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const entry = { predicate, resolve: value => { clearTimeout(timer); waiters.splice(waiters.indexOf(entry), 1); resolve(value); } };
      const timer = setTimeout(() => { waiters.splice(waiters.indexOf(entry), 1); reject(new Error(`Timed out waiting for ${type}`)); }, 5000);
      waiters.push(entry);
    });
  };
}

for (const map of ['astral']) test(`C1真实WebSocket ${map}双人多轮、超时、重复旧窗口及逐阶段恢复`, { timeout: 60000 }, async () => {
  let clock = 1000;
  const port = await freePort();
  const instance = await startStandaloneServer({ port, now: () => clock, boardRules: { chestKeyCost: 17, operationMs: 4321 } });
  const rooms = [];
  try {
    const client = new Client(`http://127.0.0.1:${port}`);
    let a = await client.create('party', { protocolVersion: 1 }); rooms.push(a);
    a.reconnection.enabled = false; a.onMessage('snapshot', () => {});
    const credential = await identity(a);
    const b = await client.joinById(a.roomId, { protocolVersion: 1 }); rooms.push(b);
    b.reconnection.enabled = false;
    const receive = inbox(b, 'snapshot'); const results = inbox(b, 'command_result');
    let resultA = inbox(a, 'command_result');
    const authority = await (await import('@colyseus/core')).matchMaker.getLocalRoomById(a.roomId);
    let seqA = 0, seqB = 0;
    async function command(room, type, payload) {
      const sequence = room === a ? ++seqA : ++seqB;
      room.send('command', { protocolVersion: 1, sequence, type, payload });
      return (room === a ? resultA : results)(r => r.sequence === sequence);
    }
    assert.equal((await command(a, 'lobby_rules', { map })).ok, true);
    assert.equal((await command(a, 'start_board_turns', {})).ok, true);
    const generation = authority.session.preparation.generation;
    await command(a,'board_load_ready',{generation}); await command(b,'board_load_ready',{generation});
    let state = await receive(s => s.board?.mode === 'board_turns');
    assert.equal(state.board.chestKeyCost,17);
    assert.equal(state.board.operationMs,4321);
    assert.equal(state.board.window.deadline,clock+4321);
    const originalWindow = state.board.window.id;
    const recoveredPhases = new Set();
    let lastPhase = '';
    for (let i=0; i<250 && authority.session.board.completedTurns<8; i++) {
      state = authority.snapshot(); const board = state.board;
      const actor = board.turnSessionId === credential.playerId ? a : b;
      if (board.turnSessionId === credential.playerId && !recoveredPhases.has(board.phase)) {
        // 真正关闭socket，再用同一bearer恢复；不靠客户端自报身份。
        recoveredPhases.add(board.phase);
        const before = structuredClone(board);
        a.connection.transport.ws.close();
        await receive(s => s.players[credential.playerId]?.online === false && s.revision >= state.revision);
        const c = await client.joinById(a.roomId, { protocolVersion: 1, recoveryToken: credential.recoveryToken }); rooms.push(c);
        c.reconnection.enabled = false; c.onMessage('snapshot',()=>{}); c.onMessage('identity',()=>{});
        const restored = await receive(s => s.players[credential.playerId]?.online && s.revision > state.revision);
        assert.deepEqual(restored.board.players, before.players);
        assert.equal(restored.board.completedTurns, before.completedTurns);
        a = c; seqA = 0; resultA = inbox(c, 'command_result');
      }
      const current = authority.session.board;
      if (current.window && current.turnSessionId === b.sessionId && !lastPhase) {
        const before = structuredClone(current);
        const bad = await command(b,'roll_dice',{windowId:originalWindow});
        assert.equal(bad.ok,false); assert.deepEqual(authority.session.board,before);
        lastPhase='tested';
      }
      // 前两轮真人命令，之后验证在线截止策略；新序号重复同一窗口也必须失败。
      if (current.window && current.completedTurns < 4) {
        const room = current.turnSessionId === credential.playerId ? a : b;
        const type = current.phase === 'await_roll' ? 'roll_dice' : current.phase === 'branch_choice' ? 'choose_branch' : 'board_choice';
        const payload = { windowId: current.window.id, ...(type === 'choose_branch' ? {to:current.branchOptions[0].to} : type === 'board_choice' ? {choice:current.window.choices[0]} : {}) };
        assert.equal((await command(room,type,payload)).ok,true);
        const after = structuredClone(authority.session.board);
        assert.equal((await command(room,type,payload)).ok,false);
        assert.deepEqual(authority.session.board,after);
      }
      const pending = authority.session.board;
      clock = pending.window ? pending.window.deadline : pending.nextStepAt;
      const revision = authority.lobby.revision;
      authority.session.tick(); authority.broadcastSnapshot();
      state = await receive(s => s.revision > revision);
      assert.equal(state.board.completedTurns, authority.session.board.completedTurns);
    }
    assert.equal(authority.session.board.completedTurns,8);
    assert.equal(authority.session.board.round,5);
    assert.ok(recoveredPhases.has('await_roll')); assert.ok(recoveredPhases.has('moving'));
    assert.ok(recoveredPhases.has('branch_choice')); assert.ok(recoveredPhases.has('landing_pending'));
    assert.equal((await command(b,'roll_dice',{windowId:originalWindow})).ok,false);
  } finally {
    await Promise.all(rooms.filter(room=>room.connection?.isOpen).map(room=>room.leave().catch(()=>{})));
    await instance.close();
  }
});

test('C2定向真实WebSocket道具命令身份、伪造数值、重复窗口及快照', { timeout: 20000 }, async () => {
  const instance = await startStandaloneServer({ port: await freePort(), now: () => 1000 });
  const rooms = [];
  try {
    const client = new Client(`http://127.0.0.1:${instance.port}`);
    const a = await client.create('party', { protocolVersion: 1 }); rooms.push(a);
    a.onMessage('snapshot',()=>{}); await identity(a);
    const b = await client.joinById(a.roomId, { protocolVersion: 1 }); rooms.push(b);
    const states = inbox(b,'snapshot'); await identity(b);
    const results = new Map([[a,inbox(a,'command_result')],[b,inbox(b,'command_result')]]);
    const sequences = new Map([[a,0],[b,0]]);
    async function command(room,type,payload) {
      const sequence=sequences.get(room)+1; sequences.set(room,sequence);
      room.send('command',{protocolVersion:1,sequence,type,payload,playerId:a.sessionId});
      return results.get(room)(r=>r.sequence===sequence);
    }
    const authority = await (await import('@colyseus/core')).matchMaker.getLocalRoomById(a.roomId);
    assert.equal((await command(a,'start_board_items',{})).ok,true);
    const generation=authority.session.preparation.generation;
    await command(a,'board_load_ready',{generation}); await command(b,'board_load_ready',{generation});
    const board=authority.session.board;
    assert.equal(board.c2,true);
    // 仅服务端测试fixture发库存，客户端仍只能提交意图。
    board.players[a.sessionId].items=['boxing_glove'];
    const payload={windowId:board.window.id,itemId:'boxing_glove',targetId:b.sessionId};
    const before=structuredClone(board);
    assert.equal((await command(b,'use_item',payload)).ok,false);
    assert.equal((await command(a,'use_item',{...payload,damage:999})).ok,false);
    assert.equal((await command(a,'use_item',{...payload,targetId:a.sessionId})).ok,false);
    assert.deepEqual(authority.session.board,before);
    assert.equal((await command(a,'use_item',payload)).ok,true);
    const after=structuredClone(authority.session.board);
    assert.equal(after.players[a.sessionId].items.length,0);
    assert.equal(after.droppedKeys[0].ownerId,b.sessionId);
    assert.equal((await command(a,'use_item',payload)).ok,false);
    assert.deepEqual(authority.session.board,after);
    b.send('request_snapshot');
    const snapshot=await states(s=>s.board?.lastItem?.item==='boxing_glove');
    assert.deepEqual(snapshot.board.players,after.players);
  } finally {
    await Promise.all(rooms.filter(r=>r.connection?.isOpen).map(r=>r.leave().catch(()=>{})));
    await instance.close();
  }
});

test('真实WebSocket恢复凭据隔离、连接接管、过期及主动退出', { timeout: 20000 }, async () => {
  let clock = 1000;
  const port = await freePort();
  const instance = await startStandaloneServer({ port, now: () => clock, recoveryMs: 100 });
  const rooms = [];
  try {
    const client = new Client(`http://127.0.0.1:${port}`);
    const a = await client.create('party', { protocolVersion: 1 }); rooms.push(a);
    a.reconnection.enabled = false;
    a.onMessage('snapshot', () => {});
    const credential = await identity(a);
    assert.equal(credential.recoveryToken.length, 43);
    const b = await client.joinById(a.roomId, { protocolVersion: 1, uid: credential.playerId }); rooms.push(b);
    b.reconnection.enabled = false;
    b.onMessage('snapshot', () => {});
    const other = await identity(b);
    assert.notEqual(other.playerId, credential.playerId);
    await assert.rejects(client.joinById(a.roomId, { protocolVersion: 1, recoveryToken: '伪造凭据', uid: credential.playerId }), /RECOVERY_EXPIRED/);
    const c = await client.joinById(a.roomId, { protocolVersion: 1, recoveryToken: credential.recoveryToken }); rooms.push(c);
    c.reconnection.enabled = false;
    const states = inbox(c, 'snapshot');
    const restored = await identity(c);
    assert.equal(restored.playerId, credential.playerId);
    c.send('request_snapshot');
    const state = await states(value => value.players[restored.playerId]?.online);
    assert.equal(Object.keys(state.players).length, 2);
    assert.ok(!JSON.stringify(state).includes(credential.recoveryToken));
    const authority = await (await import('@colyseus/core')).matchMaker.getLocalRoomById(c.roomId);
    assert.equal(authority.bindings.has(a.sessionId), false);
    const before = authority.lobby.revision;
    // 旧连接的传输gate和身份绑定均失效，不能提交领域操作。
    assert.equal(authority.gates.has(a.sessionId), false);
    assert.equal(authority.lobby.revision, before);
    await c.leave(); rooms.splice(rooms.indexOf(c), 1);
    await assert.rejects(client.joinById(a.roomId, { protocolVersion: 1, recoveryToken: credential.recoveryToken }), /RECOVERY_EXPIRED/);
    const disconnected = new Promise(resolve => {
      const original = authority.onLeave.bind(authority);
      authority.onLeave = (connection, code) => { original(connection, code); if (connection.sessionId === b.sessionId) resolve(); };
    });
    b.connection.close();
    await disconnected;
    assert.equal(authority.lobby.players[other.playerId].online, false);
    clock += 101;
    await assert.rejects(client.joinById(a.roomId, { protocolVersion: 1, recoveryToken: other.recoveryToken }), /RECOVERY_EXPIRED|not found|seat reservation expired/);
  } finally {
    await Promise.all(rooms.filter(room => room.connection?.isOpen).map(room => room.leave().catch(() => undefined)));
    await instance.close();
  }
});

test('真实WebSocket全员ready代次、失败取消、超时、离开和恢复策略', { timeout: 20000 }, async () => {
  let clock = 0;
  const instance = await startStandaloneServer({ port: await freePort(), now: () => clock, loadingMs: 1000 });
  const rooms = [];
  try {
    const client = new Client(`http://127.0.0.1:${instance.port}`);
    const a = await client.create('party', { protocolVersion: 1 }); rooms.push(a);
    const aState = inbox(a, 'snapshot'); const aResult = inbox(a, 'command_result');
    await identity(a);
    const b = await client.joinById(a.roomId, { protocolVersion: 1 }); rooms.push(b);
    b.reconnection.enabled = false;
    const bState = inbox(b, 'snapshot');
    const credential = await identity(b);
    let sequence = 0;
    const send = (type, payload = {}) => a.send('command', { protocolVersion: 1, sequence: ++sequence, type, payload });
    send('start_board_trial');
    const first = (await aState(s => s.preparation?.generation === 1)).preparation;
    assert.equal(first.players[a.sessionId], 'loading');
    send('board_load_ready', { generation: 0, playerId: b.sessionId });
    assert.equal((await aResult(r => r.sequence === sequence)).error, 'STALE_LOAD_GENERATION');
    send('board_load_ready', { generation: 1, playerId: b.sessionId });
    const partial = await bState(s => s.preparation?.players[a.sessionId] === 'ready');
    assert.equal(partial.preparation.players[b.sessionId], 'loading');
    assert.equal(partial.board, null);
    send('board_load_failed', { generation: 1 });
    await aState(s => !s.preparation && /失败/.test(s.notice));
    send('start_board_trial');
    await aState(s => s.preparation?.generation === 2);
    send('board_load_ready', { generation: 1 });
    assert.equal((await aResult(r => r.sequence === sequence)).error, 'STALE_LOAD_GENERATION');
    clock = 1000;
    await aState(s => !s.preparation && /超时/.test(s.notice));
    send('start_board_trial'); await aState(s => s.preparation?.generation === 3);
    send('board_load_cancel', { generation: 3 });
    await aState(s => !s.preparation && /取消/.test(s.notice));
    send('start_board_trial'); await aState(s => s.preparation?.generation === 4);
    await assert.rejects(client.joinById(a.roomId, { protocolVersion: 1 }), /TRIAL_ALREADY_RUNNING/);
    b.connection.close();
    await aState(s => !s.preparation && s.players[b.sessionId]?.online === false);
    const resumed = await client.joinById(a.roomId, { protocolVersion: 1, recoveryToken: credential.recoveryToken }); rooms.push(resumed);
    const resumedState = inbox(resumed, 'snapshot');
    assert.equal((await identity(resumed)).playerId, b.sessionId);
    assert.equal((await resumedState(s => s.players[b.sessionId]?.online)).preparation, null);
    send('start_board_trial'); await aState(s => s.preparation?.generation === 5);
    await resumed.leave();
    await aState(s => !s.preparation && !s.players[b.sessionId]);
    send('lobby_rules', { maxPlayers: 4 });
    for (let slot = 1; slot < 4; slot++) send('lobby_bot', { action: 'add', slot });
    await aState(s => Object.keys(s.players).length === 4);
    await assert.rejects(client.joinById(a.roomId, { protocolVersion: 1 }), /LOBBY_FULL/);
    await assert.rejects(client.joinById('B-invalid-room', { protocolVersion: 1 }), /not found/);
  } finally {
    await Promise.all(rooms.filter(room => room.connection?.isOpen).map(room => room.leave()));
    await instance.close();
  }
});

test('real WebSocket clients share authoritative lobby and cannot impersonate the host', { timeout: 20000 }, async () => {
  const port = await freePort();
  const instance = await startStandaloneServer({ port });
  const rooms = [];
  try {
    const endpoint = `http://127.0.0.1:${port}`;
    assert.equal((await (await fetch(`${endpoint}/health`)).json()).protocolVersion, 1);
    const client = new Client(endpoint);
    const a = await client.create('party', { protocolVersion: 1, name: '甲' }); rooms.push(a);
    a.onMessage('command_result', () => {});
    const stateA = inbox(a, 'snapshot');
    a.send('request_snapshot');
    await stateA(state => state.players[a.sessionId]?.name === '甲');
    const listing = await (await fetch(`${endpoint}/rooms`)).json();
    assert.ok(listing.rooms.some(room => room.roomId === a.roomId));
    const b = await new Client(endpoint).joinById(a.roomId, { protocolVersion: 1, name: '乙' }); rooms.push(b);
    const stateB = inbox(b, 'snapshot');
    const resultB = inbox(b, 'command_result');
    b.send('request_snapshot');
    await stateB(state => Object.keys(state.players).length === 2);
    await stateA(state => Object.keys(state.players).length === 2);
    b.send('command', { protocolVersion: 1, sequence: 1, type: 'lobby_rules', payload: { maxPlayers: 4 }, playerId: a.sessionId });
    assert.equal((await resultB(value => value.sequence === 1)).ok, false);
    b.send('command', { protocolVersion: 1, sequence: 2, type: 'toggle_ready' });
    assert.equal((await resultB(value => value.sequence === 2)).ok, true);
    await stateA(state => state.players[b.sessionId]?.ready === true);
    b.send('command', { protocolVersion: 1, sequence: 3, type: 'lobby_sit', payload: { slot: -1 } });
    await stateA(state => state.players[b.sessionId]?.slot === -1);
    b.send('command', { protocolVersion: 1, sequence: 4, type: 'lobby_sit', payload: { slot: 1 } });
    await stateA(state => state.players[b.sessionId]?.slot === 1 && !state.players[b.sessionId]?.ready);
    a.send('command', { protocolVersion: 1, sequence: 1, type: 'lobby_rules', payload: { maxPlayers: 4 } });
    await stateB(state => state.rules.maxPlayers === 4);
    const resized = await (await fetch(`${endpoint}/rooms`)).json();
    assert.equal(resized.rooms.find(room => room.roomId === a.roomId).maxClients, 4);
    b.send('command', { protocolVersion: 1, sequence: 2, type: 'toggle_ready' });
    assert.equal((await resultB(value => value.error === 'STALE_SEQUENCE')).ok, false);
    b.send('command', { protocolVersion: 1, sequence: 5, type: 'start_match' });
    assert.equal((await resultB(value => value.sequence === 5)).ok, false);
    a.send('command', { protocolVersion: 1, sequence: 2, type: 'start_board_trial', payload: {} });
    const loading = await stateB(state => !!state.preparation);
    a.send('command', { protocolVersion: 1, sequence: 3, type: 'board_load_ready', payload: { generation: loading.preparation.generation } });
    b.send('command', { protocolVersion: 1, sequence: 6, type: 'board_load_ready', payload: { generation: loading.preparation.generation } });
    const started = await stateB(state => state.board?.phase === 'await_roll');
    assert.equal(started.board.turnSessionId, a.sessionId);
    b.send('command', { protocolVersion: 1, sequence: 7, type: 'roll_dice', payload: {} });
    assert.equal((await resultB(value => value.sequence === 7)).ok, false);
    a.send('command', { protocolVersion: 1, sequence: 4, type: 'roll_dice', payload: {} });
    const progressed = await stateB(state => state.board?.phase === 'branch_choice' || state.board?.trace.length > 1);
    if (progressed.board.phase === 'branch_choice') {
      a.send('command', { protocolVersion: 1, sequence: 5, type: 'choose_branch', payload: { to: progressed.board.branchOptions[0].to } });
    }
    const moved = await stateB(state => state.board?.trace.length > 1);
    assert.equal(moved.board.turnSessionId, a.sessionId);
    assert.ok(moved.board.diceValue >= 2 && moved.board.diceValue <= 8);
    await assert.rejects(client.joinById(a.roomId, { protocolVersion: 1, name: 'late' }), /TRIAL_ALREADY_RUNNING/);
    await a.leave(); rooms.splice(rooms.indexOf(a), 1);
    await stateB(state => state.hostSessionId === b.sessionId && !state.players[a.sessionId] && state.board === null);
    await assert.rejects(client.create('party', { protocolVersion: 999, name: 'bad' }), /PROTOCOL_MISMATCH/);
  } finally {
    await Promise.all(rooms.map(room => room.leave()));
    await instance.close();
  }
});
