import type { CharacterMotion, CharacterRig, MinigameContext, MinigameIntent, MinigamePlayer } from '../sdk';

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
  jumpCooldown: number;
  aiTargetX: number;
  aiTargetZ: number;
  aiTimer: number;
}

export const IDLE_INTENT: MinigameIntent = { moveX: 0, moveZ: 0, primary: false, secondary: false };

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
      alive: true, jumpCooldown: 0, aiTargetX: x, aiTargetZ: z, aiTimer: 0.25 + player.slot * 0.12,
    };
  });
}

export function canJump(r: Runner): boolean {
  return r.y <= 0.05 && r.jumpCooldown <= 0;
}

export function jump(r: Runner, velocity: number, cooldown: number): void {
  r.vy = velocity;
  r.jumpCooldown = cooldown;
}

/** 非 AI 玩家：按意图移动，primary 起跳。返回本帧水平速度。 */
export function applyPlayerIntent(ctx: MinigameContext, r: Runner, intent: MinigameIntent, speed: number): { mx: number; mz: number } {
  if (intent.primary && canJump(r)) {
    jump(r, 8.4, 0.35);
    ctx.sfx('jump');
  }
  return { mx: intent.moveX * speed, mz: intent.moveZ * speed };
}

export function locomotion(r: Runner, mx: number, mz: number, falling = false): CharacterMotion {
  if (falling) return 'fall';
  if (r.y > 0 || r.vy > 0) return 'jump';
  return Math.hypot(mx, mz) > 0.2 ? 'run' : 'idle';
}

/** 朝移动方向转身，并把位置与动作同步到角色。 */
export function syncRunnerRig(r: Runner, mx: number, mz: number, time: number, motion: CharacterMotion, smoothing = 1): void {
  const previous = smoothing < 1 ? r.rig.root.position.clone() : null;
  if (Math.hypot(mx, mz) > 0.2) r.rig.root.rotation.y = Math.atan2(mx, mz);
  r.rig.root.position.set(r.x, r.y, r.z);
  if (previous && previous.distanceTo(r.rig.root.position) < 3) r.rig.root.position.lerp(previous, 1 - smoothing);
  r.rig.updateMotion(time + r.player.id, motion);
}

export function runnerPosition(runners: readonly Runner[], playerId: number): [number, number, number] | null {
  const r = runners.find((entry) => entry.player.id === playerId);
  return r ? [r.x, r.y, r.z] : null;
}
