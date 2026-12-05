import type { CharacterMotion, CharacterRig, MinigameContext, MinigamePlayer } from '../sdk';
import { LAND_TIME } from '../../game/diceJumpAnimation';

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

export function locomotion(r: Runner, mx: number, mz: number, fallThreshold: number): CharacterMotion {
  if (!r.grounded && r.vy < fallThreshold) return 'fall';
  if (!r.grounded && r.jumpsUsed > 0) return 'jump';
  return Math.hypot(mx, mz) > 0.2 ? 'run' : 'idle';
}

/** 朝移动方向转身，并把位置与动作同步到角色。 */
export function syncRunnerRig(r: Runner, mx: number, mz: number, time: number, motion: CharacterMotion, smoothing = 1, fallBlend = .15): void {
  const previous = smoothing < 1 ? r.rig.root.position.clone() : null;
  if (Math.hypot(mx, mz) > 0.2) r.rig.root.rotation.y = Math.atan2(mx, mz);
  r.rig.root.position.set(r.x, r.y, r.z);
  if (previous && previous.distanceTo(r.rig.root.position) < 3) r.rig.root.position.lerp(previous, 1 - smoothing);
  if (r.wasAirborne && r.grounded) r.landUntil = time + LAND_TIME;
  r.wasAirborne = !r.grounded;
  r.rig.updateMotion(time + r.player.id, r.alive && r.grounded && time < r.landUntil ? 'land' : motion, 0, 1, r.jumpSerial !== r.presentedJump, fallBlend);
  r.presentedJump = r.jumpSerial;
}

export function runnerPosition(runners: readonly Runner[], playerId: number): [number, number, number] | null {
  const r = runners.find((entry) => entry.player.id === playerId);
  return r ? [r.x, r.y, r.z] : null;
}
