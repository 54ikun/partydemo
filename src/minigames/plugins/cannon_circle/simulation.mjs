import manifest from './manifest.json' with { type: 'json' };
import { createRunnerState, survivalStep } from '../../../domain/minigame-simulation.mjs';
import { eliminateRunner, resolveLanding } from '../../../domain/minigame-gameplay.mjs';
import { dodgeIntent } from './bot.mjs';

const profile = {
  speed: 26, gravity: 90, maxJumps: 2, leeway: 0.3, run: 18, groundAccel: 3000, airAccel: 3000, airBrake: 3000,
  boundary: { radius: 5.75 }, fallGravity: 18,
};

export function createMinigame(options) {
  return { ...createRunnerState(manifest, options), serial: 0, waveTimer: 0.7, balls: [] };
}

function updateArena(s, random, dt) {
  s.waveTimer -= dt;
  if (s.waveTimer <= 0) {
    s.waveTimer = Math.max(0.42, 1.05 - s.elapsed * 0.038);
    const angle = Math.floor(random() * 8) / 8 * Math.PI * 2;
    const x = Math.cos(angle) * 9, z = Math.sin(angle) * 9;
    const alive = s.players.filter(p => p.alive);
    const target = alive.length ? alive[Math.floor(random() * alive.length)] : { x: 0, z: 0 };
    const dx = target.x + (random() - 0.5) * 2.2 - x, dz = target.z + (random() - 0.5) * 2.2 - z;
    const len = Math.max(0.01, Math.hypot(dx, dz)), speed = 7.2 + s.elapsed * 0.28;
    s.balls.push({ id: ++s.serial, x: x * 0.86, y: 0.55, z: z * 0.86, vx: dx / len * speed, vz: dz / len * speed, life: 3.4 });
  }
  for (const b of s.balls) {
    b.x += b.vx * dt;
    b.z += b.vz * dt;
    b.life -= dt;
  }
  s.balls = s.balls.filter(b => b.life > 0);
}

function resolveContact(s, p) {
  resolveLanding(p, true, s.tick);
  const hit = p.y < 0.95 ? s.balls.find(b => Math.hypot(p.x - b.x, p.z - b.z) < 0.78) : null;
  if (!hit || !eliminateRunner(p, s.elapsed)) return;
  p.vx = hit.vx * 0.9;
  p.vy = 7.5;
  p.vz = hit.vz * 0.9;
}

export const stepMinigame = survivalStep({ profile, updateArena, botIntent: dodgeIntent, resolveContact });
