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
  return info.invParentWorld
    .clone()
    .multiply(qWorld)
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
): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = [];

  for (const [canonical, poses] of Object.entries(posesByCanonical)) {
    const info = boneMap.get(canonical);
    if (!info || poses.length !== times.length) continue;

    const values: number[] = [];
    for (let i = 0; i < poses.length; i++) {
      const q = computeLocalQuat(info, poses[i]);
      values.push(q.x, q.y, q.z, q.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${info.bone.name}.quaternion`, times, values));
  }

  return new THREE.AnimationClip(name, duration, tracks);
}

/**
 * Synthesize clean, anatomically calibrated Idle / Walk / Jump AnimationClips
 * directly for standard 25-bone Craft humanoid skeletal meshes (such as 基础模型.glb).
 *
 * Coordinate convention verified against 基础模型.glb:
 * - UpperArm_L sits at -X, UpperArm_R at +X (character facing +Z)
 * - Downward limbs (UpperArm/Forearm/Thigh/Calf): rx < 0 swings forward (+Z), rx > 0 swings back (-Z)
 * - UpperArm_L: rz > 0 lowers arm from A-Pose toward body, rz < 0 raises arm upward
 * - UpperArm_R: rz < 0 lowers arm from A-Pose toward body, rz > 0 raises arm upward
 */
export function synthesizeHumanoidClips(root: THREE.Object3D): SynthesizedClips | null {
  const boneMap = collectBoneRestMap(root);
  if (boneMap.size < 6) {
    return null;
  }

  // Detect left-arm side sign automatically so any humanoid rig lowers/raises arms correctly
  let leftSideSign = -1;
  const uaL = boneMap.get('UpperArm_L')?.bone;
  const uaR = boneMap.get('UpperArm_R')?.bone;
  if (uaL && uaR) {
    const pL = new THREE.Vector3();
    const pR = new THREE.Vector3();
    uaL.getWorldPosition(pL);
    uaR.getWorldPosition(pR);
    leftSideSign = pL.x <= pR.x ? -1 : 1;
  }
  // When left arm is on -X (sign = -1), +rz lowers left arm & -rz lowers right arm.
  const lowerL = -leftSideSign; // +1 for 基础模型.glb
  const lowerR = leftSideSign; // -1 for 基础模型.glb

  // ── 1. IDLE (2.2s relaxed breathing + subtle pirate lookout) ──
  const idleTimes = [0, 0.55, 1.1, 1.65, 2.2];
  const idle = buildClipFromKeyframes('Idle', 2.2, idleTimes, boneMap, {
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
  });

  // ── 2. WALK (0.72s brisk energetic party stride loop) ──
  const walkTimes = [0, 0.18, 0.36, 0.54, 0.72];
  const walk = buildClipFromKeyframes('Walk', 0.72, walkTimes, boneMap, {
    Pelvis: [
      [0.05, 0.14, 0.04],
      [0.02, 0, 0],
      [0.05, -0.14, -0.04],
      [0.02, 0, 0],
      [0.05, 0.14, 0.04],
    ],
    Spine: [
      [0.08, -0.08, -0.03],
      [0.05, 0, 0],
      [0.08, 0.08, 0.03],
      [0.05, 0, 0],
      [0.08, -0.08, -0.03],
    ],
    Spine1: [
      [0.06, -0.14, 0],
      [0.03, 0, 0],
      [0.06, 0.14, 0],
      [0.03, 0, 0],
      [0.06, -0.14, 0],
    ],
    Head: [
      [-0.06, 0.08, 0],
      [-0.03, 0, 0],
      [-0.06, -0.08, 0],
      [-0.03, 0, 0],
      [-0.06, 0.08, 0],
    ],
    // Opposite arm & leg swing: at t=0 Left leg forward (-rx), Right arm forward (-rx), Left arm back (+rx)
    UpperArm_L: [
      [0.52, 0, lowerL * 0.56],
      [0.0, 0, lowerL * 0.58],
      [-0.58, 0, lowerL * 0.54],
      [0.0, 0, lowerL * 0.58],
      [0.52, 0, lowerL * 0.56],
    ],
    UpperArm_R: [
      [-0.58, 0, lowerR * 0.54],
      [0.0, 0, lowerR * 0.58],
      [0.52, 0, lowerR * 0.56],
      [0.0, 0, lowerR * 0.58],
      [-0.58, 0, lowerR * 0.54],
    ],
    Forearm_L: [
      [-0.22, 0, 0],
      [-0.38, 0, 0],
      [-0.56, 0, 0],
      [-0.36, 0, 0],
      [-0.22, 0, 0],
    ],
    Forearm_R: [
      [-0.56, 0, 0],
      [-0.36, 0, 0],
      [-0.22, 0, 0],
      [-0.38, 0, 0],
      [-0.56, 0, 0],
    ],
    Thigh_L: [
      [-0.60, 0, 0],
      [-0.05, 0, 0],
      [0.48, 0, 0],
      [-0.22, 0, 0],
      [-0.60, 0, 0],
    ],
    Thigh_R: [
      [0.48, 0, 0],
      [-0.22, 0, 0],
      [-0.60, 0, 0],
      [-0.05, 0, 0],
      [0.48, 0, 0],
    ],
    Calf_L: [
      [0.14, 0, 0],
      [0.12, 0, 0],
      [0.36, 0, 0],
      [0.86, 0, 0],
      [0.14, 0, 0],
    ],
    Calf_R: [
      [0.36, 0, 0],
      [0.86, 0, 0],
      [0.14, 0, 0],
      [0.12, 0, 0],
      [0.36, 0, 0],
    ],
    Foot_L: [
      [-0.14, 0, 0],
      [0.0, 0, 0],
      [0.24, 0, 0],
      [-0.08, 0, 0],
      [-0.14, 0, 0],
    ],
    Foot_R: [
      [0.24, 0, 0],
      [-0.08, 0, 0],
      [-0.14, 0, 0],
      [0.0, 0, 0],
      [0.24, 0, 0],
    ],
  });

  // ── 3. JUMP (0.76s dynamic crouch -> high arms-up airborne leap -> landing cushion) ──
  const jumpTimes = [0, 0.12, 0.34, 0.56, 0.76];
  const jump = buildClipFromKeyframes('Jump', 0.76, jumpTimes, boneMap, {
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
  });

  return { idle, walk, jump, clips: [idle, walk, jump] };
}
