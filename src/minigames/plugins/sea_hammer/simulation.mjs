import { createRunnerState, finishMinigame, MINIGAME_STEP, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer, eliminateRunner, frameIntent, moveRunner, resolveLanding } from '../../../domain/minigame-gameplay.mjs';
import manifest from './manifest.json' with { type: 'json' };
import arena from './arena.json' with { type: 'json' };

const turn = 2 * Math.PI;
const reach = Math.asin((arena.headHalfLength + arena.bodyRadius) / arena.radius);
const top = arena.headHeight + arena.headRadius;
const profile = { run: 0, maxJumps: 1, leeway: 0,
  boundary: { radius: arena.radius + .01 } };
const idle = { moveX: 0, moveZ: 0, primary: false, secondary: false };

// Integrate a gentle motor start, then accelerate continuously to the time limit.
function travel(t) {
  const start = Math.min(1.6, t), run = t - start;
  return 2 * (.04 * start + .42 * start ** 2 + 1.384 * run + .047 * run ** 2);
}

// Reserve a quarter turn to land and re-arm. Lock the arc at takeoff so the
// accelerating motor never changes the height of a jump in progress.
function jumpDuration(t) {
  return Math.min(.72, .75 * turn / (travel(t + 1) - travel(t)));
}

function jumpProfile(duration) {
  const gravity = 8 * 2.1 / duration ** 2;
  return { ...profile, gravity, speed: gravity * (duration - MINIGAME_STEP) / 2 };
}

export function createMinigame(options) {
  const s = createRunnerState(manifest, options);
  const random = options.random ?? seededRandom(options.seed);
  const count = s.players.length;
  const posts = s.players.map((_, i) => Math.PI / 2 + Math.round(8 * i / count) * turn / 8);
  // Vary the opening seat, never put the head on a player at spawn.
  s.start = s.angle = count === 1 ? -.45 : posts[Math.floor(random() * count)] - .59;
  s.finalTick = null;
  s.players.forEach((p, i) => {
    p.x = Math.cos(posts[i]) * arena.radius;
    p.z = Math.sin(posts[i]) * arena.radius;
    p.next = posts[i] + (posts[i] < s.start ? turn : 0);
    p.warning = false;
    if (p.ai) p.lead = .26 + random() * .1;
  });
  return s;
}

export function stepMinigame(s, inputs = new Map(), random = seededRandom(s.tick)) {
  if (s.ended) return false;
  const timeout = advanceTimer(s);
  const previous = s.angle;
  if (s.finalTick === null) s.angle = s.start + travel(s.elapsed);
  const duration = jumpDuration(s.elapsed);
  const clearUntil = s.start + travel(s.elapsed + .78 * duration);
  for (const p of s.players) {
    if (!p.alive) continue;
    const entry = p.next - reach;
    const approaching = lead => s.start + travel(s.elapsed + lead) >= entry;
    // Only cue a jump if its descent will clear the trailing cap.
    p.warning = s.finalTick === null && s.angle < entry && approaching(arena.warningSec)
      && clearUntil >= p.next + reach;
    const input = p.ai ? { ...idle, primary: approaching(p.lead * duration) } : inputs.get(p.id) ?? idle;
    const y = p.y;
    if (p.grounded) p.airTime = duration;
    moveRunner(p, frameIntent(s.finalTick === null ? input : idle, p.primaryHeld, false), jumpProfile(p.airTime), s.tick);
    resolveLanding(p, true, s.tick);
    if (s.finalTick !== null || s.angle < entry) continue;

    // Check the lowest foot position during the swept contact interval, including the trailing cap.
    const exit = p.next + reach;
    const fraction = p.y > y ? Math.max(0, (entry - previous) / (s.angle - previous))
      : Math.min(1, (exit - previous) / (s.angle - previous));
    if (y + (p.y - y) * fraction <= top) {
      eliminateRunner(p, s.elapsed);
    } else if (s.angle >= exit) {
      p.next += turn;
      if (p.ai) p.lead = .4 + (random() - .5) * (.33 + .009 * s.elapsed);
    }
  }
  if (s.finalTick === null && s.players.filter(p => p.alive).length <= (s.practice ? 0 : 1)) {
    s.finalTick = s.tick;
  }
  if (timeout || (s.finalTick !== null && s.tick - s.finalTick >= 66)) finishMinigame(s, manifest.scoring);
  return true;
}
