import { createMinigame, MINIGAME_STEP, stepMinigame } from '../../domain/minigame-simulation.mjs';
import type { MinigameContext, MinigameIntent } from '../sdk';

/** 单机固定步长；联机仅返回权威快照，不运行碰撞或胜负。 */
export function simulationDriver(ctx: MinigameContext, id: string) {
  const local = ctx.authority ? null : createMinigame({ id, players: ctx.players.map(p => ({ id: p.id, ai: p.control === 'ai' })), durationSec: ctx.durationSec });
  let remainder = 0;
  const eliminated = new Set<number>();
  const pending = new Set<number>();
  return (dt: number, intents: ReadonlyMap<number, MinigameIntent>) => {
    if (local) {
      for (const [player, intent] of intents) if (intent.primary) pending.add(player);
      remainder += dt;
      while (remainder + 1e-9 >= MINIGAME_STEP && !local.ended) {
        stepMinigame(local, intents, ctx.random, pending);
        pending.clear();
        remainder -= MINIGAME_STEP;
      }
      for (const p of local.players) if (!p.alive && !eliminated.has(p.id)) {
        eliminated.add(p.id); ctx.eliminate(p.id); ctx.sfx(id === 'cannon_circle' ? 'explosion' : 'hit');
      }
      if (local.ended) ctx.finish(local.standings);
    }
    return ctx.authority ? ctx.authority() : local!;
  };
}
