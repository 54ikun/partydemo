import manifest from './manifest.json' with { type: 'json' };
import rules from './rules.json' with { type: 'json' };
import { advanceTimer, moveRunner } from '../../../domain/minigame-gameplay.mjs';
import { createRunnerState, finishMinigame, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { chaseIntent } from './bot.mjs';

const movement = {
  run: rules.speed, groundAccel: rules.acceleration, boundary: { radius: rules.playRadius },
  gravity: 0, speed: 0, maxJumps: 0, leeway: 0,
};
const totalWeight = rules.kinds.reduce((sum, kind) => sum + kind.weight, 0);

function rollKind(random) {
  let roll = random() * totalWeight;
  return rules.kinds.findIndex(kind => (roll -= kind.weight) < 0);
}

function spawn(state, star, random, initialKind) {
  // Bounded rejection sampling: never drop a replacement under a runner or another star.
  for (let attempt = 0; attempt < 32; attempt++) {
    const angle = random() * Math.PI * 2;
    const radius = Math.sqrt(random()) * rules.playRadius;
    const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
    const nearby = p => Math.hypot(x - p.x, z - p.z) < rules.spawnPadding;
    if (state.players.some(nearby) || state.stars.some(other => !other.readyAt && nearby(other))) continue;
    Object.assign(star, { x, z, kind: initialKind ?? rollKind(random), readyAt: 0 });
    return;
  }
  star.readyAt = state.tick + 1;
}

export function createMinigame(options) {
  const state = createRunnerState(manifest, options);
  const random = options.random ?? seededRandom(options.seed);
  state.players.forEach(p => { p.score = 0; });
  state.stars = [];
  state.pickups = [];
  for (let slot = 0; slot < rules.baseStars + state.players.length; slot++) {
    const star = { slot };
    spawn(state, star, random, slot < rules.kinds.length ? slot : undefined);
    state.stars.push(star);
  }
  return state;
}

function collect(state, star) {
  // All movement is complete. Strict improvement preserves the original seat on an exact tie.
  let winner, nearest = Infinity;
  for (const p of state.players) {
    const distance = Math.hypot(p.x - star.x, p.z - star.z);
    if (distance <= rules.pickupRadius && distance < nearest) {
      winner = p;
      nearest = distance;
    }
  }
  if (!winner) return;
  winner.score += rules.kinds[star.kind].points;
  state.pickups.push({ slot: star.slot, tick: state.tick, playerId: winner.id, kind: star.kind, x: star.x, z: star.z });
  star.readyAt = state.tick + rules.respawnTicks;
}

export function stepMinigame(state, inputs = new Map(), random = seededRandom(state.tick)) {
  if (state.ended) return false;
  const timedOut = advanceTimer(state);
  state.pickups = state.pickups.filter(event => state.tick - event.tick < rules.feedbackTicks);
  for (const star of state.stars) if (star.readyAt && star.readyAt <= state.tick) spawn(state, star, random);
  // Every bot evaluates the same pre-movement positions.
  const intents = state.players.map(p => p.ai ? chaseIntent(state, p) : inputs.get(p.id));
  for (const [slot, player] of state.players.entries()) {
    const intent = intents[slot];
    moveRunner(player, {
      moveX: intent?.moveX ?? 0, moveZ: intent?.moveZ ?? 0, primary: false, primaryPressed: false,
    }, movement, state.tick);
  }
  for (const star of state.stars) if (!star.readyAt) collect(state, star);
  if (timedOut) finishMinigame(state, manifest.scoring);
  return true;
}
