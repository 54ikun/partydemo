import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { Client } from '@colyseus/sdk';
import { startStandaloneServer } from '../ds/standalone.mjs';

async function freePort() {
  const socket = createServer();
  await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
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
    const started = await stateB(state => state.board?.phase === 'await_roll');
    assert.equal(started.board.turnSessionId, a.sessionId);
    b.send('command', { protocolVersion: 1, sequence: 6, type: 'roll_dice', payload: {} });
    assert.equal((await resultB(value => value.sequence === 6)).ok, false);
    a.send('command', { protocolVersion: 1, sequence: 3, type: 'roll_dice', payload: {} });
    const progressed = await stateB(state => state.board?.phase === 'branch_choice' || state.board?.trace.length > 1);
    if (progressed.board.phase === 'branch_choice') {
      a.send('command', { protocolVersion: 1, sequence: 4, type: 'choose_branch', payload: { to: progressed.board.branchOptions[0].to } });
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
