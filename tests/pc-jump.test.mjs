import assert from 'node:assert/strict';
import test from 'node:test';
import { MINIGAME_STEP } from '../src/domain/minigame-simulation.mjs';

// Compare every single-jump sample against the closed form for the PC mover
// (gravity before input, then CharacterController.Move), on an unobstructed floor.
for (const [id, speed, gravity, maxJumps] of [['cannon_circle', 26, 90, 2], ['breaking_blocks', 13, 35, 1]]) {
  const { createMinigame, stepMinigame } = await import(`../src/minigames/plugins/${id}/simulation.mjs`);
  function fixture() {
    const state = createMinigame({ id, players: [{ id: 0 }, { id: 1 }] });
    state.waveTimer = 100;
    const p = state.players[0];
    return { p, step: primary => stepMinigame(state, new Map([[0, { moveX: 0, moveZ: 0, primary, secondary: false }]])) };
  }
  test(id + ': PC jump arc and held key through landing', () => {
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
  test(id + ': airborne button presses obey the prefab jump count', () => {
    const { p, step } = fixture();
    step(true); step(false); step(true); step(false); step(true);
    assert.equal(p.jumpSerial, maxJumps);
    assert.equal(p.jumpsUsed, maxJumps);
  });
}
