import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommandGate } from '../src/domain/network-protocol.mjs';
const command = (sequence, extra = {}) => ({ protocolVersion: 1, sequence, type: 'toggle_ready', ...extra });

test('protocol rejects incompatible, malformed, duplicate and oversized commands', () => {
  const gate = createCommandGate();
  assert.equal(gate.accept(null).ok, false);
  assert.equal(gate.accept(command(1, { protocolVersion: 2 })).error, 'PROTOCOL_MISMATCH');
  assert.equal(gate.accept(command(1)).ok, true);
  assert.equal(gate.accept(command(1)).error, 'STALE_SEQUENCE');
  assert.equal(gate.accept(command(2, { payload: '字'.repeat(2000) })).error, 'MESSAGE_TOO_LARGE');
  assert.equal(gate.accept(command(2)).ok, true);
});

test('transport-neutral rate budget refills using injected time', () => {
  let time = 0;
  const gate = createCommandGate({ now: () => time, burst: 2, perSecond: 1 });
  assert.equal(gate.accept(command(1)).ok, true);
  assert.equal(gate.accept(command(2)).ok, true);
  assert.equal(gate.accept(command(3)).error, 'RATE_LIMITED');
  time = 1000;
  assert.equal(gate.accept(command(3)).ok, true);
});
