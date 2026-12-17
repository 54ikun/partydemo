import { createRunnerState, finishMinigame, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer, durationTicks, eliminateRunner, frameIntent, MINIGAME_STEP, moveEliminated, moveRunner, resolveLanding } from '../../../domain/minigame-gameplay.mjs';
import manifest from './manifest.json' with { type: 'json' };
import arena from './arena.json' with { type: 'json' };

const rest = { moveX: 0, moveZ: 0, primary: false, secondary: false };
const jump = {
  speed: 8.2, gravity: 21, maxJumps: 1, leeway: 0, run: 0,
  groundAccel: 0, airAccel: 0, airBrake: 0, boundary: { halfWidth: arena.width / 2, halfDepth: 10 },
};
const knockbackTicks = 15;
const { holdTicks, riseTicks, graceTicks } = arena.crouch;
const leadTicks = 282;

// All seats on the same line meet the axle on exactly the same tick.
function queueRoller(state, random) {
  const tick = state.nextCrossing;
  const progress = tick / durationTicks(state.durationSec);
  const speed = (state.durationSec <= 6 ? 8.2 : 4.5) + 2.15 * progress;
  const maxDelay = (arena.start - arena.edge) / speed;
  if (tick + durationTicks(maxDelay) > durationTicks(state.durationSec)) return;
  const id = ++state.serial;
  const high = id === 1 ? false : id === 2 || (state.streak >= 2 ? !state.lastHigh : random() < .5);
  state.streak = high === state.lastHigh ? state.streak + 1 : 1;
  state.lastHigh = high;
  state.rollers.push({ id, high, speed, crossTick: tick,
    z: arena.start + (tick - state.tick) * MINIGAME_STEP * speed });
  // Short runs of three or four, then a breather. A full jump takes 0.8 s.
  state.runLeft--;
  let gap = 1.02 - .12 * progress + random() * .11;
  if (!state.runLeft) {
    gap += .43;
    state.runLeft = random() < .5 ? 3 : 4;
  }
  state.nextCrossing += Math.round(gap / MINIGAME_STEP);
}

export function createMinigame(context) {
  const state = createRunnerState(manifest, context);
  const count = state.players.length;
  state.players.forEach((p, i) => Object.assign(p, {
    x: (i - (count - 1) / 2) * arena.spacing, z: arena.start, score: 0,
    crouching: false, crouchUntil: 0, secondaryHeld: false,
    hits: 0, hitTick: -100, passed: 0,
  }));
  Object.assign(state, { rollers: [], serial: 0, streak: 0, lastHigh: false, runLeft: 4,
    nextCrossing: state.durationSec <= 6 ? 144 : leadTicks });
  queueRoller(state, context.random ?? seededRandom(context.seed));
  return state;
}

function botIntent(state, p, random) {
  const roll = state.rollers.find(r => r.id > p.passed);
  if (!roll) return rest;
  const seconds = (roll.z - p.z) / roll.speed;
  if (seconds > .72) return rest;
  if (p.observed !== roll.id) {
    p.observed = roll.id;
    const miss = .035 + .12 * state.elapsed / state.durationSec + .018 * (p.id % 3);
    p.duck = roll.high !== (random() < miss);
    p.lead = .22 + random() * .19;
  }
  if (seconds > p.lead) return rest;
  return { ...rest, primary: !p.duck, secondary: p.duck };
}

function stepPlayer(state, p, raw) {
  if (!p.alive) {
    if (p.y > arena.lava - 2) moveEliminated(p, jump.gravity);
    return;
  }
  const input = frameIntent({ ...rest, ...raw, moveX: 0, moveZ: 0 }, p.primaryHeld, p.secondaryHeld);
  p.secondaryHeld = input.secondary;
  const age = state.tick - p.hitTick;
  if (age <= knockbackTicks) {
    p.z = arena.start - (p.hits - (1 - age / knockbackTicks) ** 2) * arena.retreat;
    p.primaryHeld = input.primary;
    return;
  }
  moveRunner(p, input, jump, state.tick);
  resolveLanding(p, true, state.tick);
  // crouchUntil is the first rising tick. A new press cannot restart an unfinished rise.
  if (!p.grounded || state.tick >= p.crouchUntil + riseTicks) p.crouchUntil = 0;
  if (input.secondaryPressed && p.grounded && !p.crouchUntil) p.crouchUntil = state.tick + holdTicks;
  p.crouching = state.tick < p.crouchUntil;

  const roll = state.rollers.find(r => r.id > p.passed);
  if (!roll || roll.z - p.z > 1e-9) return;
  // Consume the crossing before knockback changes z. The same cylinder must
  // never award a point or hit again when it catches up with the player.
  p.passed = roll.id;
  const underGold = p.crouchUntil > 0 && state.tick < p.crouchUntil + graceTicks;
  if (roll.high ? underGold : p.y >= arena.silver + arena.radius) {
    p.score++;
    return;
  }
  p.hitTick = state.tick;
  p.hits++;
  p.crouching = false;
  p.crouchUntil = 0;
  p.vy = 0;
  if (arena.start - p.hits * arena.retreat < arena.edge) {
    eliminateRunner(p, state.elapsed);
    p.vz = -3.5;
    p.vy = 2.7;
    p.grounded = false;
  } else {
    p.y = 0;
    resolveLanding(p, true, state.tick);
  }
}

export function stepMinigame(state, inputs = new Map(), random = seededRandom(state.tick)) {
  if (state.ended) return false;
  const timeout = advanceTimer(state);
  for (const roll of state.rollers) roll.z = arena.start + (roll.crossTick - state.tick) * MINIGAME_STEP * roll.speed;
  while (state.rollers[0]?.z < arena.edge - 3) state.rollers.shift();
  // Keep the next roller queued beyond the right edge, even on wide screens.
  if (state.nextCrossing - state.tick <= leadTicks) queueRoller(state, random);
  for (const p of state.players) stepPlayer(state, p, p.ai ? botIntent(state, p, random) : inputs.get(p.id));
  // Let the solo fall and lava splash finish. A party match always runs to zero.
  const solo = state.practice && state.players[0];
  if (timeout || (solo && !solo.alive && state.tick - solo.hitTick >= 60)) finishMinigame(state, manifest.scoring);
  return true;
}
