import manifest from './manifest.json' with { type: 'json' };
import spec from './plaza.json' with { type: 'json' };
import { createRunnerState, finishMinigame, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer, eliminateRunner, moveRunner, resolveLanding } from '../../../domain/minigame-gameplay.mjs';
import { chase } from './bot.mjs';

const runner = {
  run: 6.2, speed: 9.6, gravity: 25, maxJumps: 1, leeway: .08,
  groundAccel: 66, airAccel: 38, airBrake: 28, boundary: spec.bounds,
};
const carrier = { ...runner, run: 7.25 };
const idle = { moveX: 0, moveZ: 0, primary: false, secondary: false };
const living = s => s.players.filter(p => p.alive);

export function floorAt(x, z) {
  let floor = 0;
  for (const a of spec.platforms) {
    const dx = x - a.x, dz = z - a.z;
    if (a.h <= floor || Math.abs(dx) > a.w / 2 || Math.abs(dz) > a.d / 2) continue;
    if (a.kind === 'stump' && dx * dx + dz * dz > a.w * a.w / 4) continue;
    floor = a.h;
  }
  return floor;
}

function deal(s, random) {
  // Seven 20 s fuses plus the last fall always finish before the 142 s runtime guard.
  const pool = living(s);
  s.holder = pool[Math.floor(random() * pool.length)].id;
  s.clock = { start: s.tick, end: s.tick + 600 + Math.floor(random() * 601) };
}

export function createMinigame(options) {
  const s = createRunnerState(manifest, options);
  const n = s.players.length;
  for (const [i, p] of s.players.entries()) {
    const a = 2 * Math.PI * i / n;
    const x = Math.sin(a) * (n <= 3 ? 4.3 : 7.6);
    const z = Math.cos(a) * (n <= 3 ? 3.4 : 5.5);
    const floor = floorAt(x,z);
    Object.assign(p, { x, z, y: floor, floor, yaw: a + Math.PI, punchAt: -100, hitAt: -100,
      stunnedUntil: 0, swingYaw: 0, landedAt: -100, decision: null, secondaryHeld: false });
  }
  s.finalAt = null;
  s.blast = null;
  s.targets = s.practice ? spec.targets.map(({x,z},i) => ({
    id: -i-1, x, z, y: 0, stunnedUntil: 0, hitAt: -100,
  })) : [];
  s.returnAt = 0;
  deal(s, options.random ?? seededRandom(options.seed));
  return s;
}

// A low stair can be walked onto. Higher ledges block only the offending axis.
function move(p, input, s) {
  const { tick } = s;
  const stunned = tick < p.stunnedUntil;
  const keys = stunned ? idle : input;
  const attack = input.secondaryPressed ?? (input.secondary && !p.secondaryHeld);
  p.secondaryHeld = !!input.secondary;
  const oldX = p.x, oldZ = p.z, oldY = p.y, grounded = p.grounded;
  if (Math.hypot(keys.moveX, keys.moveZ) > .08) p.yaw = Math.atan2(keys.moveX, keys.moveZ);
  if (!stunned && attack && tick - p.punchAt >= spec.cooldown) {
    p.punchAt = tick;
    p.swingYaw = p.yaw;
  }
  const impulse = keys.primaryPressed ?? (keys.primary && !p.primaryHeld);
  moveRunner(p, { ...keys, primaryPressed: impulse }, p.id === s.holder ? carrier : runner, tick);
  const top = Math.max(oldY, p.y) + (grounded && p.vy <= 0 ? .47 : .001);
  if (floorAt(p.x, oldZ) > top) { p.x = oldX; p.vx = 0; }
  if (floorAt(p.x, p.z) > top) { p.z = oldZ; p.vz = 0; }
  p.floor = floorAt(p.x, p.z);
  p.y -= p.floor;
  resolveLanding(p, true, tick);
  p.y += p.floor;
  if (!grounded && p.grounded) p.landedAt = tick;
}

function targetOf(p, others, tick) {
  const fx = Math.sin(p.swingYaw), fz = Math.cos(p.swingYaw);
  let best, distance = Infinity;
  for (const q of others) {
    if (q === p || tick < q.stunnedUntil || Math.abs(q.y-p.y) > spec.verticalReach) continue;
    const x = q.x-p.x, z = q.z-p.z, d = Math.hypot(x,z);
    if (d > spec.reach || (d > .65 && x*fx + z*fz < d * .35)) continue;
    // Participants are in seat order, so equal distances always break the same way.
    if (d < distance) { best = q; distance = d; }
  }
  return best;
}

function resolvePunches(s, players) {
  const { tick, holder } = s;
  const strikes = new Set();
  const others = players.concat(s.targets);
  for (const p of players) {
    if (tick - p.punchAt !== spec.windup || tick < p.stunnedUntil) continue;
    const q = targetOf(p, others, tick);
    if (!q) continue;
    strikes.add(q);
    // Only the holder at the start of this frame can pass the bomb.
    if (p.id === holder) {
      s.holder = q.id;
      if (s.practice) s.returnAt = tick + spec.returnDelay;
    }
  }
  for (const q of strikes) {
    q.hitAt = tick;
    q.stunnedUntil = tick + spec.stun;
    if (q.id >= 0) {
      q.vx = q.vz = 0;
      if (tick - q.punchAt < spec.windup) q.punchAt = -100;
    }
  }
}

function detonate(s, random) {
  const victim = s.players.concat(s.targets).find(p => p.id === s.holder);
  s.blast = { tick: s.tick, id: victim.id, x: victim.x, y: victim.y, z: victim.z };
  if (victim.id >= 0) {
    eliminateRunner(victim, s.elapsed);
    victim.vx = victim.vy = victim.vz = 0;
    victim.y = victim.floor;
    victim.grounded = true;
  }
  if (s.practice || living(s).length === 1) {
    s.holder = null;
    s.finalAt = s.tick;
  } else deal(s, random);
}

export function stepMinigame(s, inputs = new Map(), random) {
  if (s.ended) return false;
  advanceTimer(s);
  if (s.finalAt !== null) {
    // Allow the final fall to play before the result overlay. Rank at the explosion, not after it.
    if (s.tick - s.finalAt >= spec.finale) {
      const result = { ...s, elapsed: s.finalAt / 60 };
      finishMinigame(result, manifest.scoring);
      s.standings = result.standings;
      s.ended = true;
    }
    return true;
  }
  if (s.practice && s.holder < 0 && s.tick >= s.returnAt) s.holder = s.players[0].id;
  const players = living(s);
  for (const p of players) {
    if (p.ai && (!p.decision || (s.tick + p.id) % 8 === 0)) p.decision = chase(p, players, s, floorAt);
  }
  for (const p of players) {
    move(p, p.ai ? p.decision : inputs.get(p.id) ?? idle, s);
    if (p.ai) p.decision.primaryPressed = p.decision.secondaryPressed = false;
  }
  resolvePunches(s, players);
  if (s.tick >= s.clock.end) detonate(s, random ?? seededRandom(s.tick));
  return true;
}
