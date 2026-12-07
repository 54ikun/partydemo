import type { CharacterMotion } from '../sdk';
import type { Runner } from './runner';
import { LAND_TIME } from '../../game/diceJumpAnimation';

interface Pose {
  tick: number;
  x: number;
  y: number;
  z: number;
  vy: number;
  alive: boolean;
  grounded: boolean;
  jumpsUsed: number;
  jumpSerial: number;
}

/** 仅采样已收到的姿态；不外推、不回写 Runner 或权威模拟。 */
export function runnerPresentation(networked: boolean, fallThreshold = 0, fallBlend = .15) {
  const tracks = new Map<number, { poses: Pose[]; cursor: number }>();
  return (r: Runner, tick: number, dt: number, time: number): boolean => {
    let track = tracks.get(r.player.id);
    const pose: Pose = { tick, x: r.x, y: r.y, z: r.z, vy: r.vy, alive: r.alive,
      grounded: r.grounded, jumpsUsed: r.jumpsUsed, jumpSerial: r.jumpSerial };
    let reset = !track;
    if (track) {
      const last = track.poses[track.poses.length - 1];
      reset = tick < last.tick || tick - last.tick > 15
        || Math.hypot(pose.x - last.x, pose.y - last.y, pose.z - last.z) > 3;
    }
    if (reset) {
      track = { poses: [pose], cursor: tick / 60 };
      tracks.set(r.player.id, track);
      r.rig.root.position.set(pose.x, pose.y, pose.z);
    }
    track = track!;
    if (tick > track.poses[track.poses.length - 1].tick) track.poses.push(pose);
    const latest = tick / 60;
    // 积压时只追到已收到的时间区间，避免重播过时路径。
    if (latest - track.cursor > 0.15) track.cursor = latest - (networked ? 0.05 : 1 / 60);
    track.cursor = Math.min(latest, track.cursor + Math.max(0, dt));
    while (track.poses.length > 1 && track.poses[1].tick / 60 <= track.cursor + 1e-9) track.poses.shift();
    const a = track.poses[0], b = track.poses[1] ?? a;
    const alpha = a === b ? 0 : Math.max(0, Math.min(1, (track.cursor * 60 - a.tick) / (b.tick - a.tick)));
    const root = r.rig.root;
    const x = a.x + (b.x - a.x) * alpha, y = a.y + (b.y - a.y) * alpha, z = a.z + (b.z - a.z) * alpha;
    const dx = x - root.position.x, dz = z - root.position.z;
    const speed = !reset && dt > 0 ? Math.hypot(dx, dz) / dt : 0;
    root.position.set(x, y, z);
    if (speed > 0.05 && a.alive) {
      const target = Math.atan2(dx, dz);
      const delta = Math.atan2(Math.sin(target - root.rotation.y), Math.cos(target - root.rotation.y));
      root.rotation.y += Math.max(-12 * dt, Math.min(12 * dt, delta));
    }
    const vy = a.vy + (b.vy - a.vy) * alpha;
    if (reset || !a.alive) {
      r.landUntil = 0;
      r.wasAirborne = false;
      r.presentedJump = a.jumpSerial;
    } else if (r.wasAirborne && a.grounded) {
      r.landUntil = time + LAND_TIME;
    }
    r.wasAirborne = a.alive && !a.grounded;
    const motion: CharacterMotion = !a.alive || (!a.grounded && (y < -0.001 || vy < fallThreshold)) ? 'fall'
      : !a.grounded && a.jumpsUsed > 0 ? 'jump' : a.grounded && time < r.landUntil ? 'land'
      : speed > 0.05 ? 'walk' : 'idle';
    // 与棋盘同一 walk 动作及其 2.55 单位/秒基准，步频跟随可见位移。
    r.rig.updateMotion(time + r.player.id, motion, 0, speed / 2.55, a.jumpSerial !== r.presentedJump, fallBlend);
    r.presentedJump = a.jumpSerial;
    return a.alive;
  };
}
