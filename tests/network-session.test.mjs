import test from 'node:test';
import assert from 'node:assert/strict';
import { createNetworkSession } from '../src/domain/network-session.mjs';
import { joinLobby } from '../src/domain/network-lobby.mjs';
const mapData = { nodes: [{ kind: 1, edges: [[1, 0], [2, 0]] }, { kind: 5, edges: [[0, 0]] }, { kind: 5, edges: [[0, 0]] }] };

test('session orchestrates an explicitly limited board trial without coupling to transport', () => {
  let time = 100;
  const session = createNetworkSession({ maps: { pirate: mapData }, now: () => time, random: () => 0, diceRules: { minDice: 1, maxDice: 6 } });
  joinLobby(session.lobby, 'host', '甲');
  assert.equal(session.command('host', 'start_board_trial', {}).ok, false);
  joinLobby(session.lobby, 'guest', '乙');
  assert.equal(session.command('guest', 'start_board_trial', {}).error, 'HOST_ONLY');
  assert.equal(session.command('host', 'start_board_trial', {}).ok, true);
  assert.equal(session.command('host', 'lobby_rules', { map: 'wreck' }).ok, false);
  assert.equal(session.command('guest', 'roll_dice', {}).ok, false);
  const generation = session.preparation.generation;
  assert.equal(session.board, null);
  session.command('host', 'board_load_ready', { generation });
  assert.equal(session.board, null);
  session.command('guest', 'board_load_ready', { generation });
  assert.equal(session.command('host', 'roll_dice', {}).ok, true);
  const revision = session.lobby.revision;
  assert.equal(session.tick(), false);
  time += 250;
  assert.equal(session.tick(), true);
  assert.equal(session.board.phase, 'branch_choice');
  assert.ok(session.lobby.revision > revision);
  assert.equal(session.command('host', 'choose_branch', { to: 1 }).ok, true);
  assert.equal(session.board.phase, 'landing_pending');
  assert.equal(session.command('host', 'roll_dice', {}).ok, false);
  session.cancelTrial();
  assert.equal(session.snapshot().board, null);
  assert.equal(session.command('host', 'start_match', {}).error, 'MATCH_NOT_IMPLEMENTED');
});

test('trial does not silently accept bots or mini-only mode', () => {
  const session = createNetworkSession({ maps: { pirate: mapData } });
  joinLobby(session.lobby, 'host', '甲');
  joinLobby(session.lobby, 'guest', '乙');
  session.command('host', 'lobby_bot', { action: 'add' });
  assert.equal(session.command('host', 'start_board_trial', {}).error, 'TRIAL_REQUIRES_HUMANS');
  session.command('host', 'lobby_bot', { action: 'remove', slot: 2 });
  session.command('host', 'lobby_rules', { mode: 'mini' });
  assert.equal(session.command('host', 'start_board_trial', {}).error, 'TRIAL_BOARD_MODE_ONLY');
});
