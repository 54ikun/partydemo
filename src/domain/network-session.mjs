import { createLobby, applyLobbyCommand, joinLobby, leaveLobby } from './network-lobby.mjs';
import { createBoardTrial, applyBoardCommand, advanceBoard } from './network-board.mjs';
import { resumeTurns } from './board-turns.mjs';

/** Session orchestration remains transport independent, including its clock and RNG. */
export function createNetworkSession({ maps, random = Math.random, now = Date.now, recoveryMs = 60_000, loadingMs = 90_000, boardRules = {}, diceRules = { minDice: 2, maxDice: 8 } }) {
  const lobby = createLobby();
  let board = null;
  let preparation = null;
  let generation = 0;
  let trialGeneration = 0;
  let notice = '';
  const cancelPreparation = reason => {
    if (!preparation) return;
    preparation = null;
    notice = reason;
    lobby.revision += 1;
  };
  const deadlines = new Map();
  const remove = id => {
    cancelPreparation('玩家离开，地图准备已取消');
    deadlines.delete(id);
    leaveLobby(lobby, id);
    board = null;
    lobby.revision += 1;
  };
  return {
    join(id, name) {
      if (board || preparation) return { ok: false, error: 'TRIAL_ALREADY_RUNNING' };
      return joinLobby(lobby, id, name);
    },
    disconnect(id) {
      if (!lobby.players[id]) return;
      cancelPreparation('玩家断线，地图准备已取消；席位仍保留60秒');
      lobby.players[id].online = false;
      deadlines.set(id, now() + recoveryMs);
      lobby.revision += 1;
    },
    canResume(id) { return !!lobby.players[id] && (!deadlines.has(id) || deadlines.get(id) > now()); },
    resume(id) {
      if (!lobby.players[id] || (deadlines.has(id) && deadlines.get(id) <= now())) return false;
      const wasDisconnected = deadlines.has(id);
      deadlines.delete(id);
      lobby.players[id].online = true;
      if (wasDisconnected && board?.mode === 'board_turns') resumeTurns(board, id, now());
      lobby.revision += 1;
      return true;
    },
    leave: remove,
    lobby,
    get board() { return board; },
    get preparation() { return preparation; },
    command(id, type, payload) {
      if (!lobby.players[id]?.online) return { ok: false, error: 'PLAYER_OFFLINE' };
      if (['board_load_ready', 'board_load_failed', 'board_load_cancel'].includes(type)) {
        if (!preparation || payload?.generation !== preparation.generation || !Object.hasOwn(preparation.players, id)) return { ok: false, error: 'STALE_LOAD_GENERATION' };
        if (now() >= preparation.deadline) {
          cancelPreparation('地图准备超时，已返回大厅');
          return { ok: false, error: 'LOAD_TIMEOUT' };
        }
        if (type !== 'board_load_ready') {
          cancelPreparation(type === 'board_load_failed' ? '玩家资源加载失败，准备已取消；可重新启动重试' : '玩家取消了地图准备');
          return { ok: true };
        }
        preparation.players[id] = 'ready';
        if (Object.entries(preparation.players).every(([pid, status]) => status === 'ready' && lobby.players[pid]?.online)) {
          trialGeneration = preparation.generation;
          board = preparation.board;
          if (board.mode === 'board_turns') resumeTurns(board, board.turnSessionId, now());
          preparation = null;
          notice = '';
        }
        lobby.revision += 1;
        return { ok: true };
      }
      if (type === 'start_board_trial' || type === 'start_board_turns') {
        if (lobby.hostSessionId !== id) return { ok: false, error: 'HOST_ONLY' };
        if (board || preparation) return { ok: false, error: 'TRIAL_ALREADY_RUNNING' };
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).length) return { ok: false, error: 'INVALID_PAYLOAD' };
        const players = Object.values(lobby.players);
        if (lobby.rules.mode !== 'board') return { ok: false, error: 'TRIAL_BOARD_MODE_ONLY' };
        if (players.length < 2 || players.some(player => player.bot || player.slot < 0 || !player.online)) return { ok: false, error: 'TRIAL_REQUIRES_HUMANS' };
        preparation = { generation: ++generation, map: lobby.rules.map, deadline: now() + loadingMs, board: createBoardTrial({ map: lobby.rules.map, mapData: maps[lobby.rules.map], players, random, now, ...boardRules, ...(type === 'start_board_turns' ? { mode: 'board_turns', generation } : {}) }), players: Object.fromEntries(players.map(player => [player.sessionId, 'loading'])) };
        notice = '';
        lobby.revision += 1;
        return { ok: true };
      }
      if (preparation && type !== 'lobby_chat') return { ok: false, error: 'TRIAL_LOADING' };
      if (board) {
        if (type === 'lobby_chat') return applyLobbyCommand(lobby, id, type, payload);
        const result = applyBoardCommand(board, id, type, payload, { mapData: maps[board.map], random, now, ...diceRules });
        if (result.ok) lobby.revision += 1;
        return result;
      }
      return applyLobbyCommand(lobby, id, type, payload);
    },
    tick() {
      let expired = false;
      if (preparation && now() >= preparation.deadline) {
        cancelPreparation('地图准备超时，已返回大厅');
        expired = true;
      }
      for (const [id, deadline] of deadlines) {
        if (now() >= deadline) { remove(id); expired = true; }
      }
      if (!board) return expired;
      const before = board.revision;
      advanceBoard(board, { mapData: maps[board.map], now, random, ...diceRules, isOnline: id => lobby.players[id]?.online });
      if (before === board.revision) return false;
      lobby.revision += 1;
      return true;
    },
    cancelTrial() {
      if (!board) return;
      board = null;
      lobby.revision += 1;
    },
    snapshot() { return { ...lobby, board, preparation, trialGeneration, notice }; },
  };
}
