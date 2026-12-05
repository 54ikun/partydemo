import { AnimationClip, AnimationMixer, MathUtils, Object3D, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';

export const DICE_IMPACT = .50;
export const DICE_JUMP_BLEND = { enter: .09, exit: .14, idleExitPhase: .93 };
export const LAND_TIME = .19;
const pulse = (t: number, start: number, peak: number, end: number) =>
  MathUtils.smoothstep(t, start, peak) * (1 - MathUtils.smoothstep(t, peak, end));

/** Author poses from THIS model's standing pose and limb lengths. All angles are deltas
 * around character-space axes; no imported jump keys, root motion or events are read. */
export function buildCharacterJumps(root: Object3D, idle: AnimationClip) {
  const mixer = new AnimationMixer(root);
  mixer.clipAction(idle).play();
  mixer.update(0);
  root.updateMatrixWorld(true);
  const tracks = ['Hips','Spine','Spine1','Neck','Head', ...['Left','Right'].flatMap(s =>
    ['Shoulder','Arm','ForeArm','Hand','UpLeg','Leg','Foot'].map(j => s+j))].map(name => {
    const bone = root.getObjectByName('mixamorig'+name);
    if (!bone?.parent) throw new Error('角色跳跃缺少骨骼：'+name);
    return { name, bone, rest: bone.quaternion.clone(), inv: bone.parent.getWorldQuaternion(new Quaternion()).invert() };
  });
  const pelvis = tracks[0].bone, home = pelvis.position.clone(), parent = pelvis.parent!;
  const worldUp = parent.worldToLocal(pelvis.getWorldPosition(new Vector3()).add(new Vector3(0,1,0))).sub(home);
  const soles = ['LeftFoot','LeftToeBase','RightFoot','RightToeBase'].map(n => root.getObjectByName('mixamorig'+n)!);
  const footY = () => Math.min(...soles.map(b => b.getWorldPosition(new Vector3()).y));
  const atRest = footY(), legLength = pelvis.getWorldPosition(new Vector3()).y - atRest;
  function bake(kind: 'diceJump'|'jump'|'fall'|'land', duration: number) {
    const count = Math.ceil(duration*60), times = Array.from({length:count+1},(_,i)=>i*duration/count);
    const values = tracks.map(()=>[] as number[]), positions: number[] = [];
    for (const t of times) {
      const board = kind === 'diceJump', mini = kind === 'jump', land = kind === 'land';
      const crouch = board ? pulse(t,0,.20,.32) : land ? pulse(t,-.09,.055,LAND_TIME) : 0;
      const up = board ? pulse(t,.30,.52,.75) : mini ? MathUtils.smoothstep(t,0,.22)*(1-.65*MathUtils.smoothstep(t,.28,.50)) : 0;
      const catchFloor = board ? pulse(t,.69,.79,.99) : 0;
      const load = crouch+catchFloor;
      const brace = kind === 'fall' ? 1 : 0;
      for (const [i,{name,bone,rest,inv}] of tracks.entries()) {
        const left = name.startsWith('Left'), joint = name.replace(/^(Left|Right)/,'');
        const mirror = left ? 1 : -1;
        let x = 0, z = 0;
        switch (joint) {
          case 'Hips': x=5*load-2*up; break;
          case 'Spine': x=10*load-4*up+3*brace; break;
          case 'Spine1': x=4*load-3*up; break;
          case 'Neck': case 'Head': x=-4*load-3*up; break;
          case 'UpLeg': x=-32*load-(mini&&left?40:23)*up-13*brace; break;
          case 'Leg': x=66*load+(mini&&left?72:49)*up+26*brace; break;
          case 'Foot': x=-32*load-10*up-11*brace; break;
          case 'Shoulder': x=board&&!left ? -12*pulse(t,.21,.48,.72) : -3*up; break;
          case 'Arm':
            x=board ? (left ? 18*pulse(t,0,.20,.36)-37*pulse(t,.18,.37,.54)+15*pulse(t,.39,.55,.73)
              : 24*pulse(t,0,.21,.36)-121*pulse(t,.20,DICE_IMPACT,.77)) + 8*catchFloor
              : -((left?38:47)*up)-15*brace+9*load;
            z=mirror*(board&&left?11*pulse(t,.36,.57,.83):8*brace); break;
          case 'ForeArm':
            x=board ? (left ? -27*pulse(t,.21,.40,.62) : -24*pulse(t,.23,.38,.56)-10*up)-14*catchFloor
              : -(left?34:28)*up-16*brace-13*load; break;
          case 'Hand': x=board ? 7*pulse(t,.21,.34,.50)-6*pulse(t,.43,.56,.74) : -5*up; break;
        }
        const rot = new Quaternion().setFromAxisAngle(new Vector3(1,0,0),MathUtils.degToRad(x));
        rot.premultiply(new Quaternion().setFromAxisAngle(new Vector3(0,0,1),MathUtils.degToRad(z)));
        bone.quaternion.copy(inv).multiply(rot).multiply(inv.clone().invert()).multiply(rest);
        values[i].push(...bone.quaternion.toArray());
      }
      pelvis.position.copy(home);
      // On ground the feet determine pelvis height. In the arena the simulation
      // owns airborne height; bent knees must lift the feet without lifting the root twice.
      const flight = board ? MathUtils.clamp((t-.29)/.42,0,1) : 0;
      if (board || land) pelvis.position.addScaledVector(worldUp, atRest-footY()+legLength*.98*4*flight*(1-flight));
      positions.push(...pelvis.position.toArray());
    }
    pelvis.position.copy(home); tracks.forEach(({bone,rest})=>bone.quaternion.copy(rest));
    return new AnimationClip(kind, duration, [
      ...tracks.map(({bone},i)=>new QuaternionKeyframeTrack(bone.name+'.quaternion',times,values[i])),
      new VectorKeyframeTrack(pelvis.name+'.position',times,positions),
    ]);
  }
  try {
    return {diceJump:bake('diceJump',1.04),jump:bake('jump',.52),fall:bake('fall',.30),land:bake('land',LAND_TIME)};
  } finally { mixer.stopAllAction(); mixer.uncacheRoot(root); root.updateMatrixWorld(true); }
}
