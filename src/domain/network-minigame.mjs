import { createMinigameRuntime, SERVER_MAX_STEPS, validIntent } from './minigame-simulation.mjs';
import { discoverMinigames } from './minigame-discovery.mjs';
import { supportsPlayers } from './minigame-manifest.mjs';
import { createMinigameSettlement } from './minigame-rewards.mjs';
import { preTurn, roundExtensions } from './board-items.mjs';
import { continueNetworkRound } from './board-turns.mjs';

const { entries: defaultCatalog } = await discoverMinigames();

export function resumeBoardRound(board, deps, time, order = board.order) {
  if (board.c4) roundExtensions(board, deps);
  board.order = order;
  board.turnSessionId = order[0];
  board.trace = [board.players[board.turnSessionId].nodeId];
  preTurn(board, board.turnSessionId, deps);
  continueNetworkRound(board, time);
}

/** 仅服务端会话持有输入、随机流和时钟，不进入公开快照。 */
export function createMinigameCoordinator({ now, random, loadingMs, rules = {} }) {
  const catalog = rules.catalog ?? defaultCatalog;
  const poolFor = count => catalog.filter(entry => supportsPlayers(entry.manifest, count));
  let current = null, runtime = null, lastTime = 0;
  let settle = null, nextOrder = null;
  const inputs = new Map(), received = new Map();
  const jumpPresses = new Set();
  let serial = 0;
  const introMs = rules.introMs ?? 3000, resultMs = rules.resultMs ?? 5000;
  const clear = id => { inputs.delete(id); received.delete(id); jumpPresses.delete(current?.ids.indexOf(id)); };
  function reset() {
    runtime?.stop();
    runtime = null;
    settle = null;
    nextOrder = null;
    current = null;
    inputs.clear(); received.clear(); jumpPresses.clear();
  }
  return {
    clear, reset,
    hasGameFor: count => poolFor(count).length > 0,
    get state() { return current; },
    begin(board, roster) {
      reset();
      const seed = Math.floor(random() * 2 ** 32);
      const ids = Object.values(roster).filter(p => p.slot >= 0).sort((a,b) => a.slot-b.slot).map(p => p.sessionId);
      const pool = poolFor(ids.length);
      if (!pool.length) return false;
      const { manifest, simulation } = pool[(board.round - 2) % pool.length];
      try {
        const participants = ids.map((_, id) => id);
        settle = createMinigameSettlement(participants, manifest.scoring, random, manifest.tieBreak);
        runtime = createMinigameRuntime({
          id: manifest.id, players: participants.map(id => ({ id })), seed,
          durationSec: manifest.timer === 'elimination' ? manifest.durationSec : rules.durationSec ?? manifest.durationSec,
        }, simulation, SERVER_MAX_STEPS);
      } catch (error) {
        console.error('[minigames] 模拟初始化失败', error);
        reset();
        return false;
      }
      current = { generation: `${board.generation}:${++serial}`, phase: 'loading', deadline: now() + loadingMs, seed,
        ready: Object.fromEntries(ids.map(id => [id, false])), ids,
        simulation: runtime.state, rewards: [] };
      return true;
    },
    command(id, type, payload) {
      const fail = error => ({ ok: false, error });
      if (!current || !current.ids.includes(id) || !payload || typeof payload !== 'object' || Array.isArray(payload) || payload.generation !== current.generation) return fail('STALE_MINIGAME_GENERATION');
      if (type === 'minigame_load_failed') {
        if (current.phase !== 'loading' || Object.keys(payload).length !== 1) return fail('INVALID_MINIGAME_PHASE');
        return { ok: true, cancel: true };
      }
      if (type === 'minigame_ready') {
        if (current.phase !== 'loading' || now() >= current.deadline || Object.keys(payload).length !== 1) return fail('INVALID_MINIGAME_PHASE');
        current.ready[id] = true;
        return { ok: true };
      }
      if (type !== 'minigame_input' || current.phase !== 'playing') return fail('INVALID_MINIGAME_PHASE');
      if (Object.keys(payload).length !== 3 || !validIntent(payload.intent) || !Number.isInteger(payload.tick) || payload.tick < current.simulation.tick - 30 || payload.tick > current.simulation.tick + 6) return fail('INVALID_MINIGAME_INPUT');
      if (received.has(id) && now() - received.get(id) < 60) return fail('MINIGAME_INPUT_RATE');
      if (payload.intent.primary) jumpPresses.add(current.ids.indexOf(id));
      inputs.set(id, { ...payload.intent }); received.set(id, now());
      return { ok: true };
    },
    tick(board, deps) {
      if (!current) return false;
      const time = now();
      if (current.phase === 'loading') {
        if (time >= current.deadline) return 'cancel';
        if (Object.entries(current.ready).every(([id, ready]) => ready && deps.isOnline(id))) {
          current.phase = 'intro'; current.deadline = time + introMs; return true;
        }
        return false;
      }
      if (current.phase === 'intro') {
        if (time < current.deadline) return false;
        current.phase = 'playing'; lastTime = time; inputs.clear(); received.clear(); return true;
      }
      if (current.phase === 'playing') {
        const seconds = (time - lastTime) / 1000;
        lastTime = Math.max(lastTime, time);
        for (const id of current.ids) if (!deps.isOnline(id) || time - (received.get(id) ?? -Infinity) > 300) clear(id);
        const intents = new Map([...inputs].map(([id, value]) => [current.ids.indexOf(id), value]));
        try {
          const changed = runtime.advance(seconds, intents, jumpPresses) > 0;
          if (changed) jumpPresses.clear();
          if (current.simulation.ended) {
            const result = settle(current.simulation.standings, id => board.players[current.ids[id]]);
            if (!result) return false;
            nextOrder = result.order.map(id => current.ids[id]);
            current.rewards = result.rewards;
            current.phase = 'result';
            current.deadline = time + resultMs;
            inputs.clear(); received.clear();
          }
          return changed;
        } catch (error) {
          console.error('[minigames] 模拟或结算异常，取消本局', error);
          reset();
          return 'failed';
        }
      }
      if (time < current.deadline) return false;
      if (board.c4 && board.round > board.matchRules.rounds) return 'finished';
      resumeBoardRound(board, deps, time, nextOrder);
      reset();
      return true;
    },
  };
}
