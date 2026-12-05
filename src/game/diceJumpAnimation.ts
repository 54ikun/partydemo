import { AnimationClip, AnimationMixer, LoopOnce, MathUtils, Object3D, Quaternion, Vector3 } from 'three';

const smooth = MathUtils.smoothstep;

/** Bake the planted crouch and landing on the shared character skeleton. */
export function refineDiceJump(root: Object3D, idle: AnimationClip, source: AnimationClip): AnimationClip {
  const clip = source.clone();
  const time = clip.tracks.find(track => track.name === 'mixamorigHips.position')?.times;
  if (!time || time.length < 2) return source;
  const mixer = new AnimationMixer(root);
  const idleAction = mixer.clipAction(idle).play();
  mixer.update(0);
  root.updateMatrixWorld(true);

  // Capture the balanced standing pose before sampling the original lower body.
  bakeJumpArms(root, clip, time);
  // Keep the trunk facing the dice rather than twisting into the old one-handed hit.
  for (const [joint, lean] of [['Hips', 4], ['Spine', 5], ['Spine1', 3], ['Spine2', 2], ['Neck', -4], ['Head', -3]] as const) {
    const bone = root.getObjectByName(`mixamorig${joint}`);
    const track = clip.tracks.find(t => t.name === `mixamorig${joint}.quaternion`);
    if (!bone?.parent || !track) continue;
    const axis = new Vector3(1, 0, 0).applyQuaternion(bone.parent.getWorldQuaternion(new Quaternion()).invert());
    const pitch = new Quaternion();
    track.times = time;
    track.values = new Float32Array(time.length * 4);
    for (const [i, t] of time.entries()) {
      const crouch = smooth(t, 0, .28) * (1 - smooth(t, .28, .51));
      const landing = smooth(t, .7, .84) * (1 - smooth(t, .84, 1.04));
      pitch.setFromAxisAngle(axis, MathUtils.degToRad(lean * (crouch + landing))).multiply(bone.quaternion).toArray(track.values, i * 4);
    }
  }

  const legs = ['Left', 'Right'].flatMap(side => {
    const [thigh, calf, foot, toe] = ['UpLeg', 'Leg', 'Foot', 'ToeBase'].map(name => root.getObjectByName(`mixamorig${side}${name}`));
    if (!thigh?.parent || !calf || !foot || !toe) return [];
    const bones = [thigh, calf, foot, toe];
    const tracks = clip.tracks.filter(track => bones.some(bone => track.name === `${bone.name}.quaternion`));
    if (tracks.length !== bones.length) return [];
    const ankle = foot.getWorldPosition(new Vector3());
    const forward = toe.getWorldPosition(new Vector3()).sub(ankle);
    forward.y = 0;
    return [{
      thigh, calf, foot, toe, bones,
      tracks: bones.map(bone => tracks.find(track => track.name === `${bone.name}.quaternion`)!),
      local: bones.map(bone => bone.quaternion.clone()),
      ankle, forward: forward.normalize(),
      footRotation: foot.getWorldQuaternion(new Quaternion()),
      toeRotation: toe.getWorldQuaternion(new Quaternion()),
    }];
  });
  idleAction.stop();
  if (legs.length !== 2) return source;

  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();

  const rotations = legs.map(() => Array.from({ length: 4 }, () => new Float32Array(time.length * 4)));
  for (const [frame, t] of time.entries()) {
    mixer.setTime(t);
    root.updateMatrixWorld(true);
    // Keep the original pose at the dice contact and blend into it from each plant.
    const airborne = smooth(t, .385, .545) * (1 - smooth(t, .685, .825));
    // A small bend at takeoff and touchdown avoids snapping into full extension.
    const takeoff = smooth(t, .34, .415) * (1 - smooth(t, .415, .48));
    const landing = smooth(t, .77, .825) * (1 - smooth(t, .825, .88));
    const extensionMargin = MathUtils.lerp(.006, .001, airborne) + .022 * Math.max(takeoff, landing);
    for (const [index, leg] of legs.entries()) {
      const { thigh, calf, foot, toe, bones } = leg;
      const original = bones.map(bone => bone.quaternion.clone());
      if (airborne < 1) {
        const ankle = leg.ankle.clone().lerp(foot.getWorldPosition(new Vector3()), airborne);
        const footRotation = leg.footRotation.clone().slerp(foot.getWorldQuaternion(new Quaternion()), airborne);
        const toeRotation = leg.toeRotation.clone().slerp(toe.getWorldQuaternion(new Quaternion()), airborne);
        bones.forEach((bone, i) => bone.quaternion.slerp(leg.local[i], 1 - airborne));
        plantLeg(thigh, calf, foot, ankle, leg.forward, extensionMargin);
        foot.quaternion.copy(calf.getWorldQuaternion(new Quaternion()).invert().multiply(footRotation));
        toe.quaternion.copy(foot.getWorldQuaternion(new Quaternion()).invert().multiply(toeRotation));
        const release = smooth(airborne, .65, 1);
        bones.forEach((bone, i) => bone.quaternion.slerp(original[i], release));
      }
      bones.forEach((bone, i) => bone.quaternion.toArray(rotations[index][i], frame * 4));
      // Mixer bindings can skip writes when a track repeats its previous value.
      bones.forEach((bone, i) => bone.quaternion.copy(original[i]));
    }
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(root);

  for (const [index, leg] of legs.entries()) {
    leg.tracks.forEach((track, i) => {
      track.times = time;
      track.values = rotations[index][i];
    });
  }
  return clip;
}

// The right hand reaches for the dice; the left stays low to balance the jump.
function bakeJumpArms(root: Object3D, clip: AnimationClip, times: Float32Array): void {
  const pitchAxis = new Vector3(1, 0, 0);
  const delta = new Quaternion();
  const swing = (t: number, start: number, peak: number, end: number) =>
    smooth(t, start, peak) * (1 - smooth(t, peak, end));
  for (const side of ['Left', 'Right']) {
    const leading = side === 'Right';
    for (const joint of ['Shoulder', 'Arm', 'ForeArm', 'Hand']) {
      const bone = root.getObjectByName(`mixamorig${side}${joint}`);
      const track = clip.tracks.find(t => t.name === `${bone?.name}.quaternion`);
      if (!bone?.parent || !track) continue;
      const rest = bone.quaternion.clone();
      // Express one anatomical axis in each joint's own parent coordinates.
      const parentInverse = bone.parent.getWorldQuaternion(new Quaternion()).invert();
      const axis = pitchAxis.clone().applyQuaternion(parentInverse);
      const outwardAxis = new Vector3(0, 0, 1).applyQuaternion(parentInverse);
      const outward = new Quaternion();
      track.times = times;
      track.values = new Float32Array(times.length * 4);
      for (const [i, t] of times.entries()) {
        if (!leading) {
          // Jump-and-reach: both arms help launch, then the free arm reverses
          // while the other hand is still reaching (Harman et al., 1990).
          const load = swing(t, 0, .245, .44);
          const drive = swing(t, .235, .425, .65);
          const sweep = swing(t, .425, .625, .84);
          const cushion = swing(t, .69, .845, 1.06);
          const pitch = joint === 'Arm' ? 22 * load - 37 * drive + 19 * sweep - 12 * cushion
            : joint === 'ForeArm' ? -32 * swing(t, .265, .455, .655) - 17 * swing(t, .72, .87, 1.07)
            : joint === 'Shoulder' ? 4 * load - 6 * drive + 3 * sweep
            : 7 * swing(t, .255, .40, .52) - 8 * swing(t, .47, .62, .79) + 4 * cushion;
          const open = joint === 'Arm' ? 12 * sweep + 7 * cushion : 0;
          delta.setFromAxisAngle(axis, MathUtils.degToRad(pitch))
            .premultiply(outward.setFromAxisAngle(outwardAxis, MathUtils.degToRad(open)))
            .multiply(rest).toArray(track.values, i * 4);
          continue;
        }
        // Overlap the arcs so the wrists keep travelling as the upper arms reverse.
        // Ease the offset in after standing and out before blending to idle.
        const beat = t + .026 * smooth(t, 0, .18) * (1 - smooth(t, .94, 1.10));
        const back = swing(beat, 0, .26, .47);
        const reach = swing(beat, .24, .575, .89);
        const catchLanding = swing(beat, .73, .89, 1.09);
        const degrees = joint === 'Shoulder' ? 4 * back - 16 * swing(beat, .22, .55, .89)
          : joint === 'Arm' ? 28 * back - 112 * reach + 12 * catchLanding
          : joint === 'ForeArm' ? -29 * swing(beat, .30, .43, .58) - 12 * swing(beat, .45, .61, .80)
            - 14 * swing(beat, .68, .84, 1.04)
          : 10 * swing(beat, .28, .42, .58) - 8 * swing(beat, .48, .62, .79) + 6 * catchLanding;
        delta.setFromAxisAngle(axis, MathUtils.degToRad(degrees)).multiply(rest).toArray(track.values, i * 4);
      }
    }
  }
}

function plantLeg(thigh: Object3D, calf: Object3D, foot: Object3D, ankle: Vector3, forward: Vector3, extensionMargin: number): void {
  const hip = thigh.getWorldPosition(new Vector3());
  const knee = calf.getWorldPosition(new Vector3());
  const upperLength = hip.distanceTo(knee);
  const lowerLength = knee.distanceTo(foot.getWorldPosition(new Vector3()));
  const axis = ankle.clone().sub(hip).normalize();
  const minReach = Math.abs(upperLength - lowerLength) + .001;
  const maxReach = upperLength + lowerLength - extensionMargin;
  const reach = MathUtils.clamp(hip.distanceTo(ankle), minReach, maxReach);

  // Use the standing foot direction as the knee pole, even near full extension.
  const upper = knee.sub(hip);
  const bend = forward.clone().addScaledVector(axis, -forward.dot(axis)).normalize();
  const along = (upperLength ** 2 - lowerLength ** 2 + reach ** 2) / (2 * reach);
  const out = Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2));
  const nextKnee = hip.clone().addScaledVector(axis, along).addScaledVector(bend, out);
  const nextAnkle = hip.clone().addScaledVector(axis, reach);
  pointBone(thigh, upper, nextKnee.clone().sub(hip));
  pointBone(calf, foot.getWorldPosition(new Vector3()).sub(nextKnee), nextAnkle.sub(nextKnee));
}

function pointBone(bone: Object3D, from: Vector3, to: Vector3): void {
  const parent = bone.parent!.getWorldQuaternion(new Quaternion());
  const swing = new Quaternion().setFromUnitVectors(from.normalize(), to.normalize());
  bone.quaternion.premultiply(parent.clone().invert().multiply(swing).multiply(parent)).normalize();
}
