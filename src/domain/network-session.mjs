import { createLobby, applyLobbyCommand } from './network-lobby.mjs';
import { createBoardTrial, applyBoardCommand, advanceBoard } from './network-board.mjs';

/** Session orchestration remains transport independent, including its clock and RNG. */
export function createNetworkSession({ maps, random = Math.random, now = Date.now, diceRules = { minDice: 2, maxDice: 8 } }) {
  const lobby = createLobby();
  let board = null;
  return {
    lobby,
    get board() { return board; },
    command(id, type, payload) {
      if (type === 'start_board_trial') {
        if (lobby.hostSessionId !== id) return { ok: false, error: 'HOST_ONLY' };
        if (board) return { ok: false, error: 'TRIAL_ALREADY_RUNNING' };
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).length) return { ok: false, error: 'INVALID_PAYLOAD' };
        const players = Object.values(lobby.players);
        if (lobby.rules.mode !== 'board') return { ok: false, error: 'TRIAL_BOARD_MODE_ONLY' };
        if (players.length < 2 || players.some(player => player.bot || player.slot < 0)) return { ok: false, error: 'TRIAL_REQUIRES_HUMANS' };
        board = createBoardTrial({ map: lobby.rules.map, mapData: maps[lobby.rules.map], players, random, now });
        lobby.revision += 1;
        return { ok: true };
      }
      if (board) {
        if (type === 'lobby_chat') return applyLobbyCommand(lobby, id, type, payload);
        const result = applyBoardCommand(board, id, type, payload, { mapData: maps[board.map], random, now, ...diceRules });
        if (result.ok) lobby.revision += 1;
        return result;
      }
      return applyLobbyCommand(lobby, id, type, payload);
    },
    tick() {
      if (!board) return false;
      const before = board.revision;
      advanceBoard(board, { mapData: maps[board.map], now });
      if (before === board.revision) return false;
      lobby.revision += 1;
      return true;
    },
    cancelTrial() {
      if (!board) return;
      board = null;
      lobby.revision += 1;
    },
    snapshot() { return { ...lobby, board }; },
  };
}
