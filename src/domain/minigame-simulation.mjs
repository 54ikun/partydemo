import { assertParticipants, rankMinigame } from './minigame-ranking.mjs';
import { advanceTimer, durationTicks, frameIntent, MINIGAME_STEP, moveEliminated, moveRunner } from './minigame-gameplay.mjs';

export { MINIGAME_STEP };
export const LOCAL_MAX_STEPS = 3;
export const SERVER_MAX_STEPS = 15;
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The owner supplies active time only. Drop excess time, never carry a backlog across frames. */
export function createFixedClock(maxSteps) {
  let remainder = 0;
  return (seconds, step) => {
    if (!Number.isFinite(seconds) || seconds <= 0) return 0;
    remainder += Math.min(seconds, maxSteps * MINIGAME_STEP);
    let count = 0;
    while (count < maxSteps && remainder + 1e-9 >= MINIGAME_STEP) {
      remainder = Math.max(0, remainder - MINIGAME_STEP);
      count++;
      if (!step()) break;
    }
    return count;
  };
}

function rosterIds(players, practice) {
  const ids = players.map(p => p.id);
  assertParticipants(ids, ids, practice);
  if (practice && players[0].ai) throw new Error('单人练习需要一名真人玩家');
  return ids;
}

/** One private clock and RNG per match. Only state is serializable; no scene or wall clock here. */
export function createMinigameRuntime(context, rules, maxSteps = LOCAL_MAX_STEPS) {
  const { id, players, durationSec, seed } = context;
  const practice = context.practice === true;
  const participants = rosterIds(players, practice);
  if (!Number.isFinite(durationSec) || durationSec <= 0) throw new Error('无效的小游戏时长');
  const random = seededRandom(seed);
  const state = rules.createMinigame({ id, players, durationSec, seed, random, practice });
  assertParticipants(participants, state.players.map(p => p.id), practice);
  if (state.id !== id || state.durationSec !== durationSec || state.tick !== 0 || state.ended) throw new Error('小游戏初始状态无效');
  const clock = createFixedClock(maxSteps);
  let previous = new Map();
  const limit = durationTicks(durationSec);
  let stopped = false;
  return {
    state,
    stop() { stopped = true; },
    advance(seconds, intents, presses) {
      if (stopped || state.ended) return 0;
      let first = true;
      try {
        return clock(seconds, () => {
          const next = state.tick + 1;
          // Local edges are consumed inside each tick, never on a render-only frame.
          const sampled = typeof intents === 'function';
          const frame = sampled ? intents() : new Map();
          if (!sampled) {
            for (const p of players) {
              if (p.ai) continue;
              const held = previous.get(p.id) ?? idle;
              frame.set(p.id, frameIntent(intents.get(p.id) ?? idle, held.primary, held.secondary, first, presses?.has(p.id)));
            }
            previous = frame;
          }
          rules.stepMinigame(state, frame, random, presses);
          first = false;
          if (presses?.size) presses = new Set();
          // A broken plugin must not stall the room or invent a timeout ranking.
          if (state.tick !== next || (!state.ended && next >= limit)) throw new Error('小游戏逻辑帧或超时处理异常');
          if (state.ended) {
            assertParticipants(participants, state.players.map(p => p.id), practice);
            assertParticipants(participants, state.standings.map(s => s.playerId), practice);
          }
          return !state.ended;
        });
      } catch (error) {
        stopped = true;
        throw error;
      }
    },
  };
}
export function validIntent(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === 4
    && ['moveX', 'moveZ'].every(k => Number.isFinite(value[k]) && Math.abs(value[k]) <= 1)
    && Math.hypot(value.moveX, value.moveZ) <= 1.000001
    && typeof value.primary === 'boolean' && typeof value.secondary === 'boolean';
}
const idle = { moveX: 0, moveZ: 0, primary: false, secondary: false };

/** Common spawn and tick order for the two survival games. */
export function createRunnerState(manifest, { id = manifest.id, durationSec = manifest.durationSec, players, practice = false }) {
  if (id !== manifest.id) throw new Error('小游戏 ID 与插件不匹配');
  rosterIds(players, practice);
  return {
    ...(practice ? { practice: true } : {}),
    id, durationSec, tick: 0, elapsed: 0, ended: false, standings: [],
    players: players.map((p, slot) => {
      const angle = slot / players.length * Math.PI * 2 + Math.PI / 4;
      return {
        id: p.id, ai: !!p.ai, x: Math.cos(angle) * 3.05, y: 0, z: Math.sin(angle) * 3.05,
        vx: 0, vy: 0, vz: 0, alive: true, eliminatedAt: -1, grounded: true,
        lastGroundedTick: 0, jumpsUsed: 0, jumpSerial: 0, primaryHeld: false,
      };
    }),
  };
}

export function survivalStep({ profile, updateArena, botIntent, resolveContact }) {
  return (state, inputs = new Map(), random = seededRandom(state.tick), jumpPresses) => {
    if (state.ended) return false;
    const timedOut = advanceTimer(state);
    updateArena(state, random, MINIGAME_STEP);
    for (const player of state.players) {
      if (!player.alive) {
        moveEliminated(player, profile.fallGravity);
        continue;
      }
      const raw = inputs.get(player.id) ?? idle;
      const input = player.ai ? botIntent(state, player, random, profile.run)
        : raw.primaryPressed === undefined ? frameIntent(raw, player.primaryHeld, false, true, jumpPresses?.has(player.id)) : raw;
      moveRunner(player, input, profile, state.tick);
      resolveContact(state, player);
    }
    if (timedOut || state.players.filter(p => p.alive).length <= (state.practice ? 0 : 1)) finishMinigame(state, 'survival');
    return true;
  };
}

/** Calculate ranks after all players have resolved the same tick. */
export function finishMinigame(state, scoring) {
  if (state.ended) return false;
  state.standings = rankMinigame(state.players.map(p => ({
    playerId: p.id, eliminatedAt: p.eliminatedAt, score: p.score, jumps: p.jumpSerial,
  })), scoring, state.elapsed, undefined, state.practice);
  state.ended = true;
  return true;
}
