import assert from 'node:assert/strict';
import test from 'node:test';
import { MINIGAME_STEP } from '../src/domain/minigame-simulation.mjs';
import { frameIntent, moveRunner, resolveLanding } from '../src/domain/minigame-gameplay.mjs';
import { fixtureCatalog } from './fixtures/minigame.mjs';

// Compare every single-jump sample against the closed form for the PC mover
// (gravity before input, then CharacterController.Move), on an unobstructed floor.
for (const [speed, gravity, maxJumps] of [[26, 90, 2], [13, 35, 1]]) {
  const { createMinigame } = fixtureCatalog[0].simulation;
  function fixture() {
    const state = createMinigame({ players: [{ id: 0 }, { id: 1 }] });
    const p = state.players[0];
    const profile = { speed, gravity, maxJumps, leeway: .3, run: 1, boundary: { radius: 6 } };
    return { p, step: primary => {
      const input = frameIntent({ moveX: 0, moveZ: 0, primary, secondary: false }, p.primaryHeld, false);
      moveRunner(p, input, profile, ++state.tick);
      resolveLanding(p, true, state.tick);
    } };
  }
  test(speed + ': PC jump arc and held key through landing', () => {
    const { p, step } = fixture();
    for (let n = 1; n <= 90; n++) {
      step(true);
      const height = Math.max(0, n * speed * MINIGAME_STEP - gravity * MINIGAME_STEP ** 2 * n * (n - 1) / 2);
      assert.ok(Math.abs(p.y - height) < 1e-7, 'tick ' + n);
      assert.equal(p.jumpSerial, 1);
    }
    assert.equal(p.grounded, true);
    step(false); step(true);
    assert.equal(p.jumpSerial, 2);
  });
  test(speed + ': airborne button presses obey the profile jump count', () => {
    const { p, step } = fixture();
    step(true); step(false); step(true); step(false); step(true);
    assert.equal(p.jumpSerial, maxJumps);
    assert.equal(p.jumpsUsed, maxJumps);
  });
}
