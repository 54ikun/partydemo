import * as THREE from 'three';

export type CharacterAnimState = 'idle' | 'walk' | 'jump';

export interface SynthesizedClips {
  idle: THREE.AnimationClip;
  walk: THREE.AnimationClip;
  jump: THREE.AnimationClip;
  clips: THREE.AnimationClip[];
}

interface BoneRestInfo {
  bone: THREE.Object3D;
  restLocal: THREE.Quaternion;
  parentWorld: THREE.Quaternion;
  invParentWorld: THREE.Quaternion;
}

type WorldEulerPose = [rx: number, ry: number, rz: number];

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

const BONE_ALIASES: Record<string, string[]> = {
  Pelvis: ['Pelvis', 'Hips', 'pelvis', 'hips', 'mixamorigHips'],
  Spine: ['Spine', 'spine', 'spine_01', 'mixamorigSpine'],
  Spine1: ['Spine1', 'Spine2', 'Chest', 'spine_02', 'mixamorigSpine1', 'mixamorigSpine2'],
  Neck: ['Neck', 'neck', 'neck_01', 'mixamorigNeck'],
  Head: ['Head', 'head', 'mixamorigHead'],
  Clavicle_L: ['Clavicle_L', 'clavicle_l', 'LeftShoulder', 'mixamorigLeftShoulder'],
  Clavicle_R: ['Clavicle_R', 'clavicle_r', 'RightShoulder', 'mixamorigRightShoulder'],
  UpperArm_L: ['UpperArm_L', 'upperarm_l', 'LeftArm', 'mixamorigLeftArm'],
  UpperArm_R: ['UpperArm_R', 'upperarm_r', 'RightArm', 'mixamorigRightArm'],
  Forearm_L: ['Forearm_L', 'lowerarm_l', 'LeftForeArm', 'mixamorigLeftForeArm'],
  Forearm_R: ['Forearm_R', 'lowerarm_r', 'RightForeArm', 'mixamorigRightForeArm'],
  Hand_L: ['Hand_L', 'hand_l', 'LeftHand', 'mixamorigLeftHand'],
  Hand_R: ['Hand_R', 'hand_r', 'RightHand', 'mixamorigRightHand'],
  Thigh_L: ['Thigh_L', 'thigh_l', 'LeftUpLeg', 'mixamorigLeftUpLeg'],
  Thigh_R: ['Thigh_R', 'thigh_r', 'RightUpLeg', 'mixamorigRightUpLeg'],
  Calf_L: ['Calf_L', 'calf_l', 'LeftLeg', 'mixamorigLeftLeg'],
  Calf_R: ['Calf_R', 'calf_r', 'RightLeg', 'mixamorigRightLeg'],
  Foot_L: ['Foot_L', 'foot_l', 'LeftFoot', 'mixamorigLeftFoot'],
  Foot_R: ['Foot_R', 'foot_r', 'RightFoot', 'mixamorigRightFoot'],
};

function collectBoneRestMap(root: THREE.Object3D): Map<string, BoneRestInfo> {
  root.updateMatrixWorld(true);
  const byName = new Map<string, THREE.Object3D>();
  root.traverse((obj) => {
    if (obj.name && !byName.has(obj.name)) {
      byName.set(obj.name, obj);
    }
  });

  const result = new Map<string, BoneRestInfo>();
  for (const [canonical, candidates] of Object.entries(BONE_ALIASES)) {
    let found: THREE.Object3D | undefined;
    for (const candidate of candidates) {
      found = byName.get(candidate);
      if (found) break;
    }
    if (!found) continue;

    const parentWorld = new THREE.Quaternion();
    if (found.parent) {
      found.parent.getWorldQuaternion(parentWorld);
    }
    result.set(canonical, {
      bone: found,
      restLocal: found.quaternion.clone(),
      parentWorld,
      invParentWorld: parentWorld.clone().invert(),
    });
  }
  return result;
}

/**
 * Convert a desired world-space delta rotation (rx around +X, ry around +Y, rz around +Z)
 * into the exact local quaternion for a bone in any rest orientation (e.g. UE/Craft 25-bone rig).
 *
 * Formula: qLocalTarget = inv(qParentWorld) * qWorldDelta * qParentWorld * qRestLocal
 */
function computeLocalQuat(info: BoneRestInfo, pose: WorldEulerPose): THREE.Quaternion {
  const [rx, ry, rz] = pose;
  const qWorld = new THREE.Quaternion();
  const qTmp = new THREE.Quaternion();
  if (ry !== 0) {
    qTmp.setFromAxisAngle(Y_AXIS, ry);
    qWorld.premultiply(qTmp);
  }
  if (rx !== 0) {
    qTmp.setFromAxisAngle(X_AXIS, rx);
    qWorld.premultiply(qTmp);
  }
  if (rz !== 0) {
    qTmp.setFromAxisAngle(Z_AXIS, rz);
    qWorld.premultiply(qTmp);
  }
  return applyWorldRotation(info, qWorld);
}

function applyWorldRotation(info: BoneRestInfo, rotation: THREE.Quaternion): THREE.Quaternion {
  return info.invParentWorld
    .clone()
    .multiply(rotation)
    .multiply(info.parentWorld)
    .multiply(info.restLocal)
    .normalize();
}

function buildClipFromKeyframes(
  name: string,
  duration: number,
  times: number[],
  boneMap: Map<string, BoneRestInfo>,
  posesByCanonical: Record<string, WorldEulerPose[]>,
  armRollOffset: number,
): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = [];

  for (const [canonical, poses] of Object.entries(posesByCanonical)) {
    const info = boneMap.get(canonical);
    if (!info || poses.length !== times.length) continue;

    const values: number[] = [];
    const offset = canonical === 'UpperArm_L' ? armRollOffset : canonical === 'UpperArm_R' ? -armRollOffset : 0;
    for (const [x, y, z] of poses) {
      const q = computeLocalQuat(info, [x, y, z + offset]);
      values.push(q.x, q.y, q.z, q.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${info.bone.name}.quaternion`, times, values));
  }

  return new THREE.AnimationClip(name, duration, tracks);
}

function buildWalkClip(bones: Map<string, BoneRestInfo>): THREE.AnimationClip {
  const duration = 0.88;
  const samples = 24;
  const times = Array.from({ length: samples + 1 }, (_, index) => duration * index / samples);
  const tracks = new Map<THREE.Object3D, number[]>();
  const pelvis = bones.get('Pelvis')?.bone;
  const pelvisRest = pelvis?.position.clone();
  const pelvisUp = pelvis?.parent && pelvisRest
    ? pelvis.parent.worldToLocal(pelvis.getWorldPosition(new THREE.Vector3()).addScaledVector(Y_AXIS, 0.024)).sub(pelvisRest)
    : null;
  const pelvisValues: number[] = [];

  const arms = (['L', 'R'] as const).flatMap((side) => {
    const shoulder = bones.get(`UpperArm_${side}`)?.bone;
    const elbow = bones.get(`Forearm_${side}`)?.bone;
    const wrist = bones.get(`Hand_${side}`)?.bone;
    if (!shoulder || !elbow || !wrist) return [];
    const elbowPosition = elbow.getWorldPosition(new THREE.Vector3());
    const upper = elbowPosition.clone().sub(shoulder.getWorldPosition(new THREE.Vector3())).normalize();
    const lower = wrist.getWorldPosition(new THREE.Vector3()).sub(elbowPosition).normalize();
    return [{
      side, shoulder, elbow, upper, lower,
      shoulderRest: shoulder.getWorldQuaternion(new THREE.Quaternion()),
      elbowRest: elbow.getWorldQuaternion(new THREE.Quaternion()),
      outward: Math.sign(upper.x),
    }];
  });

  function record(bone: THREE.Object3D, q: THREE.Quaternion): void {
    bone.quaternion.copy(q);
    const values = tracks.get(bone) ?? [];
    values.push(q.x, q.y, q.z, q.w);
    tracks.set(bone, values);
  }

  function poseBone(name: string, pose: WorldEulerPose): void {
    const info = bones.get(name);
    if (info) record(info.bone, computeLocalQuat(info, pose));
  }

  const toLocal = (bone: THREE.Object3D, orientation: THREE.Quaternion) =>
    bone.parent
      ? bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(orientation)
      : orientation;

  for (let frame = 0; frame <= samples; frame += 1) {
    const phase = (frame % samples) * 2 * Math.PI / samples;
    const stride = Math.cos(phase);
    const sway = Math.sin(phase);
    poseBone('Pelvis', [0.035, 0.08 * stride, 0.024 * sway]);
    poseBone('Spine', [0.035, -0.045 * stride, -0.018 * sway]);
    poseBone('Spine1', [0.025, -0.095 * stride, -0.012 * sway]);
    poseBone('Head', [-0.025, 0.045 * stride, 0]);
    if (pelvis && pelvisRest && pelvisUp) {
      pelvis.position.copy(pelvisRest).addScaledVector(pelvisUp, sway * sway);
      pelvisValues.push(pelvis.position.x, pelvis.position.y, pelvis.position.z);
    }

    for (const side of ['L', 'R'] as const) {
      const step = phase + (side === 'L' ? 0 : Math.PI);
      const reach = Math.cos(step);
      const lift = Math.max(0, -Math.sin(step));
      poseBone(`Thigh_${side}`, [-0.05 - 0.47 * reach - 0.13 * lift, 0, 0]);
      poseBone(`Calf_${side}`, [0.13 + 0.68 * lift ** 2, 0, 0]);
      poseBone(`Foot_${side}`, [0.04 - 0.17 * reach - 0.08 * lift, 0, 0]);
    }

    for (const arm of arms) {
      // Target both segments in character space, so chest twist cannot rotate the swing out to the sides.
      const step = phase + (arm.side === 'L' ? 0 : Math.PI);
      const pitch = 0.43 * Math.cos(step) - 0.035;
      const flex = 0.13 + 0.15 * (1 - Math.cos(step - 0.28)) / 2;
      const upperDirection = new THREE.Vector3(arm.outward * 0.095, -Math.cos(pitch), -Math.sin(pitch)).normalize();
      const lowerDirection = new THREE.Vector3(arm.outward * 0.075, -Math.cos(pitch - flex), -Math.sin(pitch - flex)).normalize();
      const swing = new THREE.Quaternion().setFromUnitVectors(arm.upper, upperDirection);
      record(arm.shoulder, toLocal(arm.shoulder, swing.clone().multiply(arm.shoulderRest)));
      const elbowDirection = arm.lower.clone().applyQuaternion(swing);
      const bend = new THREE.Quaternion().setFromUnitVectors(elbowDirection, lowerDirection);
      record(arm.elbow, toLocal(arm.elbow, bend.multiply(swing).multiply(arm.elbowRest)));
    }
  }

  for (const { bone, restLocal } of bones.values()) bone.quaternion.copy(restLocal);
  if (pelvis && pelvisRest) pelvis.position.copy(pelvisRest);
  const keyframes: THREE.KeyframeTrack[] = Array.from(tracks, ([bone, values]) =>
    new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, values),
  );
  if (pelvis && pelvisValues.length) {
    keyframes.push(new THREE.VectorKeyframeTrack(`${pelvis.name}.position`, times, pelvisValues));
  }
  return new THREE.AnimationClip('Walk', duration, keyframes);
}

/**
 * Synthesize Idle, Walk and Jump clips for humanoid rigs, including Mixamo bones.
 *
 * Coordinate convention for a character facing +Z:
 * - Downward limbs (UpperArm/Forearm/Thigh/Calf): rx < 0 swings forward (+Z), rx > 0 swings back (-Z)
 * - UpperArm_L: rz > 0 lowers arm from A-Pose toward body, rz < 0 raises arm upward
 * - UpperArm_R: rz < 0 lowers arm from A-Pose toward body, rz > 0 raises arm upward
 */
export function synthesizeHumanoidClips(root: THREE.Object3D, restArmDrop = 0): SynthesizedClips | null {
  const boneMap = collectBoneRestMap(root);
  if (boneMap.size < 6) {
    return null;
  }

  const lowerL = getLeftArmLoweringSign(boneMap);
  const idle = buildIdleClip(boneMap, lowerL, restArmDrop);
  const walk = buildWalkClip(boneMap);
  const jump = buildJumpClip(boneMap, lowerL, restArmDrop);
  return { idle, walk, jump, clips: [idle, walk, jump] };
}

export function synthesizeHumanoidIdleAndWalk(root: THREE.Object3D, restArmDrop: number) {
  const bones = collectBoneRestMap(root);
  return {
    idle: buildIdleClip(bones, getLeftArmLoweringSign(bones), restArmDrop),
    walk: buildWalkClip(bones),
  };
}

function getLeftArmLoweringSign(bones: Map<string, BoneRestInfo>): number {
  const left = bones.get('UpperArm_L')?.bone;
  const right = bones.get('UpperArm_R')?.bone;
  if (!left || !right) return 1;
  return left.getWorldPosition(new THREE.Vector3()).x <= right.getWorldPosition(new THREE.Vector3()).x ? 1 : -1;
}

function buildIdleClip(boneMap: Map<string, BoneRestInfo>, lowerL: number, restArmDrop: number): THREE.AnimationClip {
  const lowerR = -lowerL;
  // ── 1. IDLE (2.2s relaxed breathing + subtle pirate lookout) ──
  const idleTimes = [0, 0.55, 1.1, 1.65, 2.2];
  return buildClipFromKeyframes('Idle', 2.2, idleTimes, boneMap, {
    Pelvis: [
      [0, 0, 0.015],
      [0.015, 0.03, 0],
      [0, 0, -0.015],
      [-0.01, -0.03, 0],
      [0, 0, 0.015],
    ],
    Spine: [
      [0.02, 0, -0.01],
      [0.05, 0.02, 0],
      [0.02, 0, 0.01],
      [-0.01, -0.02, 0],
      [0.02, 0, -0.01],
    ],
    Spine1: [
      [0.01, 0, 0],
      [-0.04, 0.025, 0],
      [0.01, 0, 0],
      [0.04, -0.025, 0],
      [0.01, 0, 0],
    ],
    Head: [
      [0.02, 0, 0],
      [-0.02, 0.11, 0.02],
      [0.03, 0, 0],
      [-0.02, -0.11, -0.02],
      [0.02, 0, 0],
    ],
    UpperArm_L: [
      [0.04, 0, lowerL * 0.58],
      [0.08, 0, lowerL * 0.53],
      [0.04, 0, lowerL * 0.58],
      [0.01, 0, lowerL * 0.61],
      [0.04, 0, lowerL * 0.58],
    ],
    UpperArm_R: [
      [0.04, 0, lowerR * 0.58],
      [0.01, 0, lowerR * 0.61],
      [0.04, 0, lowerR * 0.58],
      [0.08, 0, lowerR * 0.53],
      [0.04, 0, lowerR * 0.58],
    ],
    Forearm_L: [
      [-0.24, 0, 0],
      [-0.28, 0, 0],
      [-0.24, 0, 0],
      [-0.20, 0, 0],
      [-0.24, 0, 0],
    ],
    Forearm_R: [
      [-0.24, 0, 0],
      [-0.20, 0, 0],
      [-0.24, 0, 0],
      [-0.28, 0, 0],
      [-0.24, 0, 0],
    ],
    Thigh_L: [
      [-0.04, 0, 0.02],
      [-0.06, 0, 0.02],
      [-0.04, 0, 0.02],
      [-0.02, 0, 0.02],
      [-0.04, 0, 0.02],
    ],
    Thigh_R: [
      [-0.04, 0, -0.02],
      [-0.02, 0, -0.02],
      [-0.04, 0, -0.02],
      [-0.06, 0, -0.02],
      [-0.04, 0, -0.02],
    ],
    Calf_L: [
      [0.06, 0, 0],
      [0.09, 0, 0],
      [0.06, 0, 0],
      [0.04, 0, 0],
      [0.06, 0, 0],
    ],
    Calf_R: [
      [0.06, 0, 0],
      [0.04, 0, 0],
      [0.06, 0, 0],
      [0.09, 0, 0],
      [0.06, 0, 0],
    ],
  }, lowerL * restArmDrop);
}

function buildJumpClip(boneMap: Map<string, BoneRestInfo>, lowerL: number, restArmDrop: number): THREE.AnimationClip {
  const lowerR = -lowerL;
  // ── 3. JUMP (0.76s dynamic crouch -> high arms-up airborne leap -> landing cushion) ──
  const jumpTimes = [0, 0.12, 0.34, 0.56, 0.76];
  return buildClipFromKeyframes('Jump', 0.76, jumpTimes, boneMap, {
    Pelvis: [
      [0.08, 0, 0],
      [-0.10, 0, 0],
      [-0.14, 0, 0],
      [-0.04, 0, 0],
      [0.08, 0, 0],
    ],
    Spine: [
      [0.12, 0, 0],
      [-0.08, 0, 0],
      [-0.12, 0, 0],
      [0.04, 0, 0],
      [0.12, 0, 0],
    ],
    Spine1: [
      [0.08, 0, 0],
      [-0.10, 0, 0],
      [-0.14, 0, 0],
      [0.02, 0, 0],
      [0.08, 0, 0],
    ],
    Head: [
      [-0.04, 0, 0],
      [-0.18, 0, 0],
      [-0.16, 0, 0],
      [-0.04, 0, 0],
      [-0.04, 0, 0],
    ],
    // Arms raise cleanly overhead in a triumphant airborne leap!
    UpperArm_L: [
      [0.24, 0, lowerL * 0.20],
      [-0.42, 0, -lowerL * 1.15],
      [-0.36, 0, -lowerL * 1.35],
      [-0.25, 0, -lowerL * 0.85],
      [0.24, 0, lowerL * 0.20],
    ],
    UpperArm_R: [
      [0.24, 0, lowerR * 0.20],
      [-0.42, 0, -lowerR * 1.15],
      [-0.36, 0, -lowerR * 1.35],
      [-0.25, 0, -lowerR * 0.85],
      [0.24, 0, lowerR * 0.20],
    ],
    Forearm_L: [
      [-0.38, 0, 0],
      [-0.58, 0, 0],
      [-0.48, 0, 0],
      [-0.42, 0, 0],
      [-0.38, 0, 0],
    ],
    Forearm_R: [
      [-0.38, 0, 0],
      [-0.58, 0, 0],
      [-0.48, 0, 0],
      [-0.42, 0, 0],
      [-0.38, 0, 0],
    ],
    // Athletic staggered knee tuck in mid-air
    Thigh_L: [
      [-0.26, 0, 0],
      [-0.78, 0, 0],
      [-0.68, 0, 0],
      [-0.36, 0, 0],
      [-0.26, 0, 0],
    ],
    Thigh_R: [
      [-0.26, 0, 0],
      [-0.32, 0, 0],
      [-0.52, 0, 0],
      [-0.28, 0, 0],
      [-0.26, 0, 0],
    ],
    Calf_L: [
      [0.48, 0, 0],
      [1.15, 0, 0],
      [1.08, 0, 0],
      [0.62, 0, 0],
      [0.48, 0, 0],
    ],
    Calf_R: [
      [0.48, 0, 0],
      [0.75, 0, 0],
      [0.98, 0, 0],
      [0.52, 0, 0],
      [0.48, 0, 0],
    ],
    Foot_L: [
      [-0.08, 0, 0],
      [0.32, 0, 0],
      [0.28, 0, 0],
      [-0.04, 0, 0],
      [-0.08, 0, 0],
    ],
    Foot_R: [
      [-0.08, 0, 0],
      [0.24, 0, 0],
      [0.28, 0, 0],
      [-0.04, 0, 0],
      [-0.08, 0, 0],
    ],
  }, lowerL * restArmDrop);
}
