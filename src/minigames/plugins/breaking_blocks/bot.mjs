import { botMovement, MINIGAME_STEP } from '../../../domain/minigame-gameplay.mjs';

/** Return the next target separately: only the simulation writes player state. */
export function safeBlockIntent(state, player, random, run, support) {
  let { aiTimer, aiTargetX, aiTargetZ } = player;
  aiTimer -= MINIGAME_STEP;
  if (aiTimer <= 0 || support?.state !== 'solid') {
    aiTimer = 0.22;
    let best, distance = Infinity;
    for (const block of state.blocks) {
      if (block.state !== 'solid') continue;
      const d = Math.hypot(block.x - player.x, block.z - player.z);
      if (d < distance) { best = block; distance = d; }
    }
    if (best) {
      aiTargetX = best.x + (random() - 0.5) * 0.5;
      aiTargetZ = best.z + (random() - 0.5) * 0.5;
    }
  }
  return {
    intent: botMovement(player, aiTargetX - player.x, aiTargetZ - player.z, run),
    memory: { aiTimer, aiTargetX, aiTargetZ },
  };
}
