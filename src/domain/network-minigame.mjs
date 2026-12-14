import { createMinigame, stepMinigame, seededRandom, validIntent, MINIGAME_IDS } from './minigame-simulation.mjs';
import { minigameKeys, changeKeys, telemetry } from './board-rewards.mjs';
import { preTurn, NORMAL_ITEMS, roundExtensions } from './board-items.mjs';
import { continueNetworkRound } from './board-turns.mjs';

/** 仅服务端会话持有输入、随机流和时钟，不进入公开快照。 */
export function createMinigameCoordinator({ now, random, loadingMs, rules = {} }) {
  let current = null, simulationRandom, lastTime = 0, accumulator = 0;
  const inputs = new Map(), received = new Map();
  const jumpPresses = new Set();
  let serial = 0;
  const introMs = rules.introMs ?? 3000, resultMs = rules.resultMs ?? 5000;
  const clear = id => { inputs.delete(id); received.delete(id); jumpPresses.delete(current?.ids.indexOf(id)); };
  return {
    clear,
    reset() { current = null; inputs.clear(); received.clear(); jumpPresses.clear(); },
    get state() { return current; },
    begin(board, roster) {
      const seed = Math.floor(random() * 2 ** 32);
      const ids = Object.values(roster).filter(p => p.slot >= 0).sort((a,b) => a.slot-b.slot).map(p => p.sessionId);
      const id = MINIGAME_IDS[(board.round - 2) % MINIGAME_IDS.length];
      inputs.clear(); received.clear(); simulationRandom = seededRandom(seed);
      jumpPresses.clear();
      current = { generation: `${board.generation}:${++serial}`, phase: 'loading', deadline: now() + loadingMs, seed,
        ready: Object.fromEntries(ids.map(id => [id, false])), ids,
        simulation: createMinigame({ id, players: ids.map((_, id) => ({ id })), durationSec: rules.durationSec ?? 14 }), rewards: [] };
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
        current.phase = 'playing'; lastTime = time; accumulator = 0; inputs.clear(); received.clear(); return true;
      }
      if (current.phase === 'playing') {
        accumulator += Math.min(250, Math.max(0, time - lastTime)); lastTime = time;
        for (const id of current.ids) if (!deps.isOnline(id) || time - (received.get(id) ?? -Infinity) > 300) clear(id);
        const intents = new Map([...inputs].map(([id, value]) => [current.ids.indexOf(id), value]));
        let changed = false;
        while (accumulator + 1e-7 >= 1000 / 60 && !current.simulation.ended) {
          stepMinigame(current.simulation, intents, simulationRandom, jumpPresses); jumpPresses.clear();
          accumulator -= 1000 / 60; changed = true;
        }
        if (current.simulation.ended) {
          current.phase = 'result'; current.deadline = time + resultMs;
          const thresholds = { boxing_glove: 2, health_kit: 3, wrecking_ball: 3, rocket_skewer: 1, swap_portal: 1, cactus_disguise: 2, key_magnet: 2, star_pouch: 3, spring_boots: 2 };
          const items = new Map([1, 2, 3].map(rank => {
            const pool = NORMAL_ITEMS.filter(item => thresholds[item] <= rank);
            return [rank, pool[Math.floor(random() * pool.length)]];
          }));
          current.rewards = current.simulation.standings.map(s => {
            const playerId = current.ids[s.playerId], keys = minigameKeys(s.rank);
            const item = items.get(s.rank) ?? null;
            changeKeys(board.players[playerId], keys);
            const stats = telemetry(board.players[playerId]);
            if (s.rank === 1) stats.minigamesWon++;
            if (s.rank === current.ids.length) stats.minigamesLost++;
            if (item) board.players[playerId].items.push(item);
            return { ...s, keysAwarded: keys, itemAwarded: item };
          });
          inputs.clear(); received.clear();
        }
        return changed;
      }
      if (time < current.deadline) return false;
      if (board.c4 && board.round > board.matchRules.rounds) return 'finished';
      if (board.c4) roundExtensions(board, deps);
      board.order = current.simulation.standings.map(s => current.ids[s.playerId]);
      board.turnSessionId = board.order[0];
      board.trace = [board.players[board.turnSessionId].nodeId];
      preTurn(board, board.turnSessionId, deps); continueNetworkRound(board, time);
      current = null;
      return true;
    },
  };
}
