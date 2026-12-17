import { createMinigameRuntime, MINIGAME_STEP, type MinigameSimulation, type SimulationStanding } from '../../domain/minigame-simulation.mjs';
import type { MinigameEvent, MinigameFrame, MinigameIntent, MinigamePlayer, SimulationRules } from '../sdk';

interface DriverOptions {
  practice?: boolean;
  players: readonly MinigamePlayer[];
  durationSec: number;
  seed: number;
  authority?: () => MinigameSimulation;
  finish(standings: SimulationStanding[]): void;
}

/** 只由宿主驱动。联机连初始模拟都不创建，直接读取权威快照。 */
export function simulationDriver(ctx: DriverOptions, id: string, rules?: SimulationRules) {
  if (!ctx.authority && !rules) throw new Error(`小游戏模拟尚未预载：${id}`);
  const local = ctx.authority || !rules ? null : createMinigameRuntime({
    id, seed: ctx.seed, durationSec: ctx.durationSec, practice: ctx.practice,
    players: ctx.players.map(p => ({ id: p.id, ai: p.control === 'ai' })),
  }, rules);
  type InputMap = ReadonlyMap<number, MinigameIntent>;
  return (dt: number, intents: InputMap | (() => InputMap)) => {
    if (!local) return ctx.authority!();
    if (!local.state.ended) {
      local.advance(dt, intents);
      if (local.state.ended) ctx.finish(local.state.standings);
    }
    return local.state;
  };
}

/** 一次逻辑帧只复制一次，场景不持有可修改模拟或网络快照的引用。 */
export function frameReader() {
  let snapshot: MinigameFrame['state'] | undefined;
  return (state: MinigameSimulation): MinigameFrame => {
    if (snapshot?.tick === state.tick) return { state: snapshot, events: [] };
    const events: MinigameEvent[] = [];
    for (const p of state.players) {
      if (!p.alive && (!snapshot || snapshot.players.some(prev => prev.id === p.id && prev.alive))) {
        events.push({ type: 'eliminated', playerId: p.id, tick: Math.round(p.eliminatedAt / MINIGAME_STEP) });
      }
    }
    if (state.ended && !snapshot?.ended) events.push({ type: 'ended', tick: state.tick });
    snapshot = structuredClone(state);
    return { state: snapshot, events };
  };
}
