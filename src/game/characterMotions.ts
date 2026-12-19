import { AnimationClip, AnimationUtils, type Object3D } from 'three';

export const DICE_JUMP_BLEND = { enter: .09, exit: .14, idleExitPhase: .93 };
export const LAND_TIME = .19;
export const MOTIONS = ['Idle', 'Run', 'Jumping', 'FallDown', 'Aiming', 'MutantPunch', 'Victory', 'Defeated', 'DizzyIdle'] as const;
type MotionName = typeof MOTIONS[number];
export type CharacterMotion = 'idle' | 'walk' | 'run' | 'diceJump' | 'jump' | 'fall' | 'land' | 'victory' | 'defeated' | 'aim' | 'punch' | 'knockdown' | 'dizzy';

// Motion files use the same local skeleton as Character.glb. Never translate the
// player here: the board and the minigame simulation own world coordinates.
export function bindMotions(model: Object3D, clips: AnimationClip[]) {
  const preview = MOTIONS.map(name => {
    const clip = clips.find(c => c.name === name)?.clone();
    if (!clip?.duration || !clip.tracks.length) throw new Error(`缺少角色动作 ${name}`);
    for (const track of clip.tracks) {
      if (!model.getObjectByName(track.name.split('.')[0])) throw new Error(`${name} 骨骼不匹配：${track.name}`);
      if (track.name !== 'Root.position') continue;
      for (let i = 0; i < track.values.length; i += 3) {
        track.values[i] = track.values[i + 2] = 0;
        // FallDown ends with the head below the ground plane in the source.
        if (name === 'FallDown') track.values[i+1] += .51 * Math.max(0, Math.min(1, (track.times[i / 3] - 1.13) / .23));
      }
    }
    return clip;
  });
  const library = Object.fromEntries(preview.map(c => [c.name, c])) as Record<MotionName, AnimationClip>;
  const { Idle, Run, Jumping, FallDown, Victory, Defeated, Aiming, MutantPunch } = library;
  const jumpPart = (name: string, first: number, last: number, duration: number) => {
    const clip = AnimationUtils.subclip(Jumping, name, first, last, 30);
    const scale = duration / clip.duration;
    for (const track of clip.tracks) {
      track.scale(scale);
      if (track.name !== 'Root.position') continue;
      for (let i = 1; i < track.values.length; i += 3) {
        // The die is hit by the actual jump. In the arena physics already adds height.
        if (name !== 'diceJump') track.values[i] = Math.min(track.values[i], -.07);
      }
    }
    return clip.resetDuration();
  };
  const actions: Record<CharacterMotion, AnimationClip> = {
    idle: Idle, walk: Run, run: Run, victory: Victory, defeated: Defeated, aim: Aiming,
    punch: MutantPunch, knockdown: FallDown, dizzy: library.DizzyIdle,
    diceJump: jumpPart('diceJump', 0, 58, 1.12), jump: jumpPart('jump', 15, 27, .30),
    fall: jumpPart('fall', 26, 33, .22), land: jumpPart('land', 34, 58, LAND_TIME),
  };
  return { actions, preview, diceImpact: .48, footsteps: [Run.duration / 8, Run.duration * 5 / 8] };
}
