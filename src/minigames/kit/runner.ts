import type { CharacterRig, MinigameContext, MinigamePlayer } from '../sdk';

/** 平地跑跳类小游戏共用的角色状态，坐标为场地本地坐标。 */
export interface Runner {
  readonly player: MinigamePlayer;
  readonly rig: CharacterRig;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  alive: boolean;
  grounded: boolean;
  jumpsUsed: number;
  jumpSerial: number;
  presentedJump: number;
  wasAirborne: boolean;
  landUntil: number;
  aiTargetX: number;
  aiTargetZ: number;
  aiTimer: number;
}

/** 所有玩家沿半径 radius 的圆均匀出场。 */
export function spawnRunners(ctx: MinigameContext, radius = 3.05): Runner[] {
  return ctx.players.map((player) => {
    const theta = (player.slot / ctx.players.length) * Math.PI * 2 + Math.PI / 4;
    const x = Math.cos(theta) * radius;
    const z = Math.sin(theta) * radius;
    const rig = ctx.spawnCharacter(player.id);
    rig.root.position.set(x, 0, z);
    return {
      player, rig, x, y: 0, z, vx: 0, vy: 0, vz: 0,
      alive: true, grounded: true, jumpsUsed: 0, jumpSerial: 0, presentedJump: 0, wasAirborne: false, landUntil: 0, aiTargetX: x, aiTargetZ: z, aiTimer: 0.25 + player.slot * 0.12,
    };
  });
}

export function runnerPosition(runners: readonly Runner[], playerId: number): [number, number, number] | null {
  const r = runners.find((entry) => entry.player.id === playerId);
  return r ? [r.x, r.y, r.z] : null;
}
