import { createLobby, applyLobbyCommand, joinLobby, leaveLobby } from './network-lobby.mjs';
import { createBoardTrial, applyBoardCommand, advanceBoard } from './network-board.mjs';
import { resumeTurns } from './board-turns.mjs';
import { settleMatch } from './board-rewards.mjs';
import { createMinigameCoordinator, resumeBoardRound } from './network-minigame.mjs';

/** Session orchestration remains transport independent, including its clock and RNG. */
export function createNetworkSession({ maps, random = Math.random, now = Date.now, recoveryMs = 60_000, loadingMs = 90_000, boardRules = {}, diceRules = { minDice: 2, maxDice: 8 } }) {
  const lobby = createLobby();
  const mini = createMinigameCoordinator({ now, random, loadingMs, rules: boardRules.minigame });
  let board = null;
  let final = null;
  const finishMatch = reason => {
    if (final || !board?.c4) return;
    const players = Object.values(board.roster).sort((a, b) => a.slot - b.slot).map(p => ({ ...structuredClone(board.players[p.sessionId]), id: p.sessionId, slot: p.slot, name: p.name }));
    const { awards, ranked } = settleMatch(players);
    final = { generation: board.generation, reason, winnerId: ranked[0].id, standings: ranked, awards, completedRounds: board.round - 1 };
    for (const p of ranked) board.players[p.id].goblets = p.goblets;
    board.phase = 'finished'; board.window = null; board.branchOptions = []; board.remainingSteps = 0;
    mini.reset(); lobby.revision++;
  };
  const checkGoblets = () => {
    if (board?.c4 && Object.values(board.players).some(p => p.goblets >= board.matchRules.trophies)) finishMatch('goblets');
  };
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
    if (!final) { board = null; mini.reset(); }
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
      mini.clear(id);
      lobby.players[id].online = false;
      if (board?.turnSessionId === id && board.itemPreview) {
        board.itemPreview = null;
        board.revision++;
      }
      deadlines.set(id, now() + recoveryMs);
      lobby.revision += 1;
    },
    canResume(id) { return !!lobby.players[id] && (!deadlines.has(id) || deadlines.get(id) > now()); },
    resume(id) {
      if (!lobby.players[id] || (deadlines.has(id) && deadlines.get(id) <= now())) return false;
      const wasDisconnected = deadlines.has(id);
      deadlines.delete(id);
      mini.clear(id);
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
      if (type === 'match_return_lobby') {
        if (!final || lobby.hostSessionId !== id) return { ok: false, error: 'HOST_FINISHED_ONLY' };
        if (!payload || Object.keys(payload).length !== 1 || payload.generation !== final.generation) return { ok: false, error: 'STALE_MATCH_GENERATION' };
        board = null; final = null; mini.reset(); trialGeneration = 0;
        for (const p of Object.values(lobby.players)) p.ready = false;
        notice = '房主已返回大厅；重新开局需全员重新加载准备'; lobby.revision++;
        return { ok: true };
      }
      if (final) return type === 'lobby_chat' ? applyLobbyCommand(lobby, id, type, payload) : { ok: false, error: 'MATCH_FINISHED' };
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
      if (['start_board_trial', 'start_board_turns', 'start_board_items', 'start_board_minigames', 'start_board_match'].includes(type)) {
        if (lobby.hostSessionId !== id) return { ok: false, error: 'HOST_ONLY' };
        if (board || preparation) return { ok: false, error: 'TRIAL_ALREADY_RUNNING' };
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).length) return { ok: false, error: 'INVALID_PAYLOAD' };
        const players = Object.values(lobby.players);
        if (lobby.rules.mode !== 'board') return { ok: false, error: 'TRIAL_BOARD_MODE_ONLY' };
        if (players.length < 2 || players.some(player => player.bot || player.slot < 0 || !player.online)) return { ok: false, error: 'TRIAL_REQUIRES_HUMANS' };
        preparation = { generation: ++generation, map: lobby.rules.map, deadline: now() + loadingMs, board: createBoardTrial({ map: lobby.rules.map, mapData: maps[lobby.rules.map], players, random, now, ...boardRules, ...(type !== 'start_board_trial' ? { mode: 'board_turns', generation, c2: ['start_board_items', 'start_board_minigames', 'start_board_match'].includes(type) } : {}) }), players: Object.fromEntries(players.map(player => [player.sessionId, 'loading'])) };
        if (type === 'start_board_minigames') {
          preparation.board.c3 = true;
          preparation.board.notice = preparation.board.limits = 'C3棋盘与权威小游戏回圈；无最终整局胜负或领奖台，不按大厅轮数终止。';
        }
        if (type === 'start_board_match') {
          Object.assign(preparation.board, { c3: true, c4: true, matchRules: structuredClone(lobby.rules), roster: structuredClone(lobby.players), notice: 'C4完整棋盘比赛', limits: '' });
        }
        notice = '';
        lobby.revision += 1;
        return { ok: true };
      }
      if (preparation && type !== 'lobby_chat') return { ok: false, error: 'TRIAL_LOADING' };
      if (board) {
        if (type === 'lobby_chat') return applyLobbyCommand(lobby, id, type, payload);
        if (mini.state || type.startsWith('minigame_')) {
          const result = mini.command(id, type, payload);
          if (result.cancel) { mini.reset(); board = null; notice = '小游戏加载失败，C3已终止并返回大厅'; }
          if (result.ok && type !== 'minigame_input') lobby.revision++;
          return result;
        }
        const result = applyBoardCommand(board, id, type, payload, { mapData: maps[board.map], random, now, ...diceRules });
        if (result.ok) { checkGoblets(); lobby.revision += 1; }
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
      if (!board || final) return expired;
      const deps = { mapData: maps[board.map], now, random, isOnline: id => lobby.players[id]?.online };
      if (board.c3 && board.phase === 'round_pending') {
        if (!mini.state) {
          if (!mini.hasGameFor(board.order.length)) {
            if (board.c4 && board.round > board.matchRules.rounds) {
              finishMatch('rounds');
              return true;
            }
            resumeBoardRound(board, deps, now());
          } else if (!mini.begin(board, lobby.players)) {
            board = null;
            notice = '联机小游戏初始化失败，已返回大厅';
          }
          lobby.revision++;
          return true;
        }
        const changed = mini.tick(board, deps);
        if (changed === 'finished') finishMatch('rounds');
        if (changed === 'cancel') { mini.reset(); board = null; notice = '小游戏加载超时，C3已终止并返回大厅'; }
        if (changed === 'failed') { board = null; notice = '小游戏运行异常，本局未发奖，已返回大厅'; }
        if (changed) lobby.revision++;
        return !!changed;
      }
      const before = board.revision;
      advanceBoard(board, { mapData: maps[board.map], now, random, ...diceRules, isOnline: id => lobby.players[id]?.online });
      checkGoblets();
      if (before === board.revision && !final) return false;
      lobby.revision += 1;
      return true;
    },
    cancelTrial() {
      if (!board || final) return;
      board = null;
      mini.reset();
      lobby.revision += 1;
    },
    snapshot() { return { ...lobby, board, preparation, trialGeneration, notice, final, minigame: mini.state }; },
  };
}
