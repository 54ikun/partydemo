import { botMovement } from '../../../domain/minigame-gameplay.mjs';

export function dodgeIntent(state, player, random, run) {
  let dx = -player.x * 0.4, dz = -player.z * 0.4;
  let jump = false;
  for (const ball of state.balls) {
    const x = player.x - ball.x, z = player.z - ball.z;
    const distance = Math.hypot(x, z);
    if (distance >= 3.6 || distance <= 0.01) continue;
    const push = (3.6 - distance) * 2.2;
    dx += x / distance * push - ball.vz / 8 * 1.4;
    dz += z / distance * push + ball.vx / 8 * 1.4;
    if (distance < 1.55 && player.grounded && random() < 0.14) jump = true;
  }
  return botMovement(player, dx, dz, run, jump);
}
