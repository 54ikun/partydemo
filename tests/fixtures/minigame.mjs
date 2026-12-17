import { advanceTimer, frameIntent, moveRunner, resolveLanding } from '../../src/domain/minigame-gameplay.mjs';
import { createRunnerState, finishMinigame } from '../../src/domain/minigame-simulation.mjs';

// Synthetic rules for exercising the kernel. Never discovered or built into the game.
export const fixtureManifest = {
  id: 'fixture_runner', name: '测试玩法', icon: '◉', goal: '测试模拟', hint: '移动和跳跃',
  version: 1, enabled: true, order: 10, minPlayers: 2, maxPlayers: 8, durationSec: 3,
  scoring: 'survival', inputLayout: 'move_actions', actions: { primary: '跳跃' },
};
const profile = { speed: 13, gravity: 35, maxJumps: 2, leeway: .1, run: 8,
  groundAccel: 480, airAccel: 480, airBrake: 480, boundary: { radius: 6 } };
const idle = { moveX: 0, moveZ: 0, primary: false, secondary: false };

export function makeMinigameFixture(options = {}) {
  const manifest = { ...fixtureManifest, ...options };
  return { manifest, simulation: {
    createMinigame(context) {
      return createRunnerState(manifest, context);
    },
    stepMinigame(state, inputs = new Map(), random = Math.random, jumpPresses) {
      if (state.ended) return false;
      const timedOut = advanceTimer(state);
      for (const p of state.players) {
        if (!p.alive) continue;
        const raw = p.ai ? { ...idle, moveX: random() - .5 } : inputs.get(p.id) ?? idle;
        const input = frameIntent(raw, p.primaryHeld, false, true, jumpPresses?.has(p.id) || undefined);
        moveRunner(p, input, profile, state.tick);
        resolveLanding(p, true, state.tick);
      }
      if (timedOut || state.players.filter(p => p.alive).length <= 1) finishMinigame(state, manifest.scoring);
      return true;
    },
  } };
}

export const fixtureCatalog = [
  makeMinigameFixture(),
  makeMinigameFixture({ id: 'fixture_runner_two', order: 20 }),
];
