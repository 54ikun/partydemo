import manifest from './manifest.json' with { type: 'json' };
import { createRunnerState, survivalStep } from '../../../domain/minigame-simulation.mjs';
import { eliminateRunner, resolveLanding } from '../../../domain/minigame-gameplay.mjs';
import { safeBlockIntent } from './bot.mjs';

const profile = {
  speed: 13, gravity: 35, maxJumps: 1, leeway: 10, run: 6, groundAccel: 40.5, airAccel: 12.75, airBrake: 0,
  boundary: { halfWidth: 5.6, halfDepth: 5.6 }, fallGravity: 20,
};

export function createMinigame(options) {
  const state = createRunnerState(manifest, options);
  state.players.forEach((p, slot) => {
    p.aiTimer = 0.25 + slot * 0.12;
    p.aiTargetX = p.x;
    p.aiTargetZ = p.z;
  });
  const blocks = Array.from({ length: 25 }, (_, i) => {
    const gx = Math.floor(i / 5), gz = i % 5;
    return { gx, gz, x: gx * 2.25 - 4.5, z: gz * 2.25 - 4.5, state: 'solid', timer: 0 };
  });
  return { ...state, waveTimer: 0.9, blocks };
}

function updateArena(s, random, dt) {
  s.waveTimer -= dt;
  if (s.waveTimer <= 0) {
    s.waveTimer = Math.max(0.75, 1.55 - s.elapsed * 0.04);
    const solids = s.blocks.filter(b => b.state === 'solid');
    const count = Math.min(Math.max(1, solids.length - 3), 4 + Math.floor(s.elapsed / 4));
    for (let i = 0; i < count && solids.length; i++) {
      const block = solids.splice(Math.floor(random() * solids.length), 1)[0];
      block.state = 'shaking'; block.timer = 1.05;
    }
  }
  for (const b of s.blocks) {
    if (b.state === 'solid') continue;
    b.timer -= dt;
    if (b.timer <= 0) {
      if (b.state === 'shaking') { b.state = 'fallen'; b.timer = 2.4; }
      else { b.state = 'solid'; b.timer = 0; }
    }
  }
}

function supportAt(state, player) {
  return state.blocks.find(b => Math.abs(player.x - b.x) <= 1.08 && Math.abs(player.z - b.z) <= 1.08);
}

function botIntent(state, player, random, run) {
  const { intent, memory } = safeBlockIntent(state, player, random, run, supportAt(state, player));
  Object.assign(player, memory);
  return intent;
}

function resolveContact(state, player) {
  const floor = supportAt(state, player);
  resolveLanding(player, floor && floor.state !== 'fallen', state.tick);
  if (player.y < -2.2 && eliminateRunner(player, state.elapsed)) {
    player.vx = 0;
    player.vz = 0;
  }
}

export const stepMinigame = survivalStep({ profile, updateArena, botIntent, resolveContact });
