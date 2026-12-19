import manifest from './manifest.json' with { type: 'json' };
import rules from './rules.json' with { type: 'json' };
import { createRunnerState, finishMinigame, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer, MINIGAME_STEP as dt } from '../../../domain/minigame-gameplay.mjs';
import { arc, buildCourse, gapEnd, levelsFor, redStart, sectionAngle, surface } from './course.mjs';
import { dropIntent } from './bot.mjs';

function place(p) {
  p.x = Math.sin(p.angle) * p.radius;
  p.z = Math.cos(p.angle) * p.radius;
}

function restart(p, tick) {
  Object.assign(p, {
    angle: p.startAngle, radius: rules.startRadius, y: 0, vy: 0, vx: 0, vz: 0,
    layer: 0, target: 1, grounded: true, jumpsUsed: 0, resetAt: tick, launchTurn: 0,
  });
  place(p);
}

// The first deck is below the shoulder camera. Aim the blind launch at a safe
// runway rather than dropping a seat directly into red. Normal jumps are manual.
function launchTurn(disc, angle, tick) {
  const speed = rules.launchSpeed - rules.gravity * dt / 2;
  const time = (speed + Math.sqrt(speed ** 2 + 2 * rules.gravity * rules.levelHeight)) / rules.gravity;
  const steps = Math.ceil(time / dt);
  const landing = sectionAngle(disc, angle, tick + steps - 1);
  const first = gapEnd + .18, last = redStart - 1.1;
  if (landing >= first && landing <= last) return 0;
  const forward = (first - landing + arc) % arc, back = (landing - last + arc) % arc;
  return (forward < back ? forward : -back) / steps;
}

export function createMinigame(options) {
  const state = createRunnerState(manifest, options);
  state.discs = buildCourse(levelsFor(state.durationSec), options.random ?? seededRandom(options.seed));
  for (const [i, p] of state.players.entries()) {
    p.startAngle = i * Math.PI * 2 / state.players.length;
    p.score = 0;
    p.best = 0;
    p.scoredAt = 0;
    p.decision = null;
    p.finishTick = null;
    restart(p, 0);
  }
  return state;
}

// A jump re-tests this plane on the way down. A successful drop commits to the next one.
function advancePlayer(state, p, intent) {
  if (p.finishTick != null || (p.resetAt && state.tick - p.resetAt < 15)) return;
  const x = intent?.moveX ?? 0, z = intent?.moveZ ?? 0;
  const jump = intent?.primaryPressed ?? (intent?.primary && !p.primaryHeld);
  p.primaryHeld = !!intent?.primary;
  const launch = !p.layer && p.grounded;
  if (launch && !jump && Math.hypot(x, z) < .08) return;
  if (p.grounded && (launch || jump)) {
    if (launch) p.launchTurn = launchTurn(state.discs[0], p.angle, state.tick);
    p.vy = launch ? rules.launchSpeed : rules.jumpSpeed;
    p.grounded = false;
    p.jumpsUsed = 1;
    p.jumpSerial++;
  }

  const oldX = p.x, oldZ = p.z;
  const radial = !p.layer ? Math.min(rules.laneRadius - p.radius, 5 * dt) : x * rules.speed * dt;
  p.radius = Math.max(rules.innerLimit, Math.min(rules.outerLimit, p.radius + radial));
  const stride = -z * rules.speed / p.radius;
  p.angle += !p.layer ? p.launchTurn : stride * dt;
  place(p);
  p.vx = (p.x - oldX) / dt;
  p.vz = (p.z - oldZ) / dt;
  if (!p.grounded) {
    p.vy -= rules.gravity * dt;
    p.y += p.vy * dt;
  }
  const height = -p.target * rules.levelHeight;
  if (p.y > height || p.vy > 0) return;
  const disc = state.discs[p.target - 1];
  const kind = surface(disc, p.angle, state.tick);
  if (kind === 'red') {
    restart(p, state.tick);
    return;
  }
  p.layer = p.target;
  if (p.layer > p.best) {
    p.best = p.layer;
    p.score += p.layer;
    p.scoredAt = state.tick;
  }
  if (kind === 'gap') {
    p.grounded = false;
    p.target++;
    return;
  }
  p.y = height;
  p.grounded = true;
  p.lastGroundedTick = state.tick;
  p.vy = 0;
  p.jumpsUsed = 0;
  if (kind === 'finish') p.finishTick = state.tick;
}

export function stepMinigame(state, inputs = new Map()) {
  if (state.ended) return false;
  const timedOut = advanceTimer(state);
  for (const p of state.players) {
    if (p.ai && (!p.decision || state.tick % (10 + p.id % 4) === 0)) {
      p.decision = dropIntent(state, p);
    }
    advancePlayer(state, p, p.ai ? p.decision : inputs.get(p.id));
    if (p.decision) p.decision.primaryPressed = false;
  }
  if (timedOut || state.players.every(p => p.finishTick != null)) {
    finishMinigame(state, manifest.scoring);
    // The host resolves score ties using the pre-reward board, never client inputs.
    for (const row of state.standings) row.finishTick = state.players.find(p => p.id === row.playerId).finishTick;
  }
  return true;
}
