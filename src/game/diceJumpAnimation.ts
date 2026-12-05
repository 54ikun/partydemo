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

  const action = mixer.clipAction(source).setLoop(LoopOnce, 1);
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
  for (const track of clip.tracks) {
    if (!/^mixamorig(?:Left|Right)(?:Shoulder|Arm|ForeArm|Hand)\.quaternion$/.test(track.name)) continue;
    if (track.times.length !== time.length) continue;
    softenArmSwing(track.times, track.values);
  }
  balanceDiceArms(clip);
  return clip;
}

// Transfer part of the striking arm's swing to the supporting arm. Compare
// rotations to each arm's own first pose so their asymmetric rests stay intact.
function balanceDiceArms(clip: AnimationClip): void {
  const right = new Quaternion(), left = new Quaternion(), delta = new Quaternion();
  for (const [joint, reach] of [['Shoulder', .50], ['Arm', .72], ['ForeArm', .82], ['Hand', .72]] as const) {
    const track = (side: string) => clip.tracks.find(t => t.name === `mixamorig${side}${joint}.quaternion`);
    const r = track('Right'), l = track('Left');
    if (!r || !l || r.times.length < 2 || r.times.length !== l.times.length) continue;
    const rightStart = new Quaternion().fromArray(r.values).normalize();
    const leftStart = new Quaternion().fromArray(l.values).normalize();
    const inverseStart = rightStart.clone().invert();
    for (let i = 0; i < r.values.length; i += 4) {
      right.fromArray(r.values, i).normalize();
      left.fromArray(l.values, i).normalize();
      delta.copy(right).multiply(inverseStart);
      // Reflect the relative swing across the rig's sagittal (YZ) plane.
      delta.set(delta.x, -delta.y, -delta.z, delta.w).multiply(leftStart);
      right.slerp(rightStart, 1 - reach).toArray(r.values, i);
      left.slerp(delta, .42).toArray(l.values, i);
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

function softenArmSwing(times: Float32Array, values: Float32Array): void {
  const raw = values.slice();
  const weights = [9, 8, 7, 6, 5, 4, 3, 2, 1];
  const center = new Quaternion();
  const neighbor = new Quaternion();
  const average = new Quaternion();
  for (const [i, t] of times.entries()) {
    const takeoff = smooth(t, .285, .35) * (1 - smooth(t, .47, .55));
    const landing = smooth(t, .72, .79) * (1 - smooth(t, .97, 1.055));
    const strength = Math.max(takeoff, landing);
    if (strength === 0) continue;
    center.fromArray(raw, i * 4);
    average.set(0, 0, 0, 0);
    for (let offset = 1 - weights.length; offset < weights.length; offset++) {
      const j = MathUtils.clamp(i + offset, 0, times.length - 1);
      neighbor.fromArray(raw, j * 4);
      const weight = weights[Math.abs(offset)] * (center.dot(neighbor) < 0 ? -1 : 1);
      average.x += neighbor.x * weight;
      average.y += neighbor.y * weight;
      average.z += neighbor.z * weight;
      average.w += neighbor.w * weight;
    }
    center.slerp(average.normalize(), strength).normalize().toArray(values, i * 4);
  }
}
