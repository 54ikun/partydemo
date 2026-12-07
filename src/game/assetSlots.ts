import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import rawAssets from '../../configs/assets.json';
import runtimeMeta from '../../game-runtime.json';
import { resolveAssetUrl } from '../../vendor/lightgame/tools/assets.mjs';
import { loadModel } from '../infrastructure/assets/loadModel';
import { loadOriginalMotions, loadJogMotion, type CharacterMotion } from './originalMotions';
import { buildCharacterJumps, DICE_IMPACT, DICE_JUMP_BLEND } from './diceJumpAnimation';
import { bindJog, JOG_ASSET } from './jogAnimation';
import { synthesizeHumanoidIdleAndWalk } from './skeletonAnimations';
import { sound } from './sound';
import type { OriginalCharacterId } from '../../ds/lobby-rules.mjs';

type CharacterSlot = 'characterGoogley' | 'characterBeady' | 'characterButtons' | 'characterGoggles';
type PropSlot = 'propChest' | 'propCannon' | 'propHouse' | 'propWeaponCache';

export const ORIGINAL_CHARACTERS = {
  googley: { label: '大眼', slot: 'characterGoogley' },
  beady: { label: '豆眼', slot: 'characterBeady' },
  buttons: { label: '纽扣眼', slot: 'characterButtons' },
  goggles: { label: '护目镜', slot: 'characterGoggles' },
} as const satisfies Record<OriginalCharacterId, { label: string; slot: CharacterSlot }>;

export const CHARACTER_HEIGHT = 1.82;

export interface CharacterColorSwatch {
  id: string;
  label: string;
  hex: string;
  colorNum: number;
}

export const CHARACTER_COLOR_SWATCHES: CharacterColorSwatch[] = [
  { id: 'crimson', label: '海盗赤红', hex: '#d9483b', colorNum: 0xd9483b },
  { id: 'cobalt', label: '深海蔚蓝', hex: '#3b82d6', colorNum: 0x3b82d6 },
  { id: 'gold', label: '皇家流金', hex: '#e6a92e', colorNum: 0xe6a92e },
  { id: 'emerald', label: '翡翠苍绿', hex: '#35a865', colorNum: 0x35a865 },
  { id: 'amethyst', label: '暗夜绛紫', hex: '#9b5de5', colorNum: 0x9b5de5 },
  { id: 'coral', label: '珊瑚粉橘', hex: '#f15bb5', colorNum: 0xf15bb5 },
  { id: 'aqua', label: '碧海青瓷', hex: '#00bbf9', colorNum: 0x00bbf9 },
  { id: 'pearl', label: '象牙珍珠', hex: '#ede6d6', colorNum: 0xede6d6 },
];

interface GlbAttachmentHandle {
  readonly ready: Promise<void>;
  readonly diceJumpExitTime: number;
  update(dt: number, state: CharacterMotion, walkRate?: number, restartJump?: boolean, fallBlend?: number): 'diceImpact' | undefined;
  setTintColor(colorNum: number | null): void;
  dispose(): void;
}

export interface GlbInspectionReport {
  model: OriginalCharacterId;
  meshCount: number;
  skinnedMeshCount: number;
  boneCount: number;
  animationNames: string[];
  originalSize: [number, number, number];
  normalizedHeight: number;
}

export interface GlbPreviewHandle {
  report: GlbInspectionReport;
  setRotationDeg(deg: number): void;
  setTintColor(colorNum: number | null): void;
  playClip(index: number): void;
  getActiveClipIndex(): number;
  update(dt: number): void;
  dispose(): void;
}

const assetsMap = rawAssets as Record<string, string>;
const cdnBaseUrl =
  typeof (runtimeMeta as { cdnBase?: string }).cdnBase === 'string'
    ? (runtimeMeta as { cdnBase: string }).cdnBase
    : '';

let activeRenderer: THREE.WebGLRenderer | null = null;
const gltfPromiseCache = new Map<string, Promise<GLTF>>();
const jumpClipCache = new WeakMap<THREE.Object3D, ReturnType<typeof buildCharacterJumps>>();
let characterColorTintEnabled = true;

export function bindAssetRenderer(renderer: THREE.WebGLRenderer): void {
  activeRenderer = renderer;
}

export function isCharacterColorTintEnabled(): boolean {
  return characterColorTintEnabled;
}

export function setCharacterColorTintEnabled(enabled: boolean): void {
  characterColorTintEnabled = enabled;
}

function normalizeGlbAssetInput(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return '';
  return /^(?:https?:\/\/|blob:|data:|\/Game\/|Game\/|\/Glb\/|Glb\/|assets\/|\.\.?\/)/i.test(trimmed)
    ? trimmed
    : `Game/${trimmed.replace(/^\/+/, '')}`;
}

function getSlotAssetPath(slot: CharacterSlot | PropSlot): string {
  const raw = assetsMap[slot];
  return typeof raw === 'string' ? raw.trim() : '';
}

function loadCachedGlb(path: string): Promise<GLTF> {
  if (!activeRenderer) {
    return Promise.reject(new Error('Renderer not bound before GLB asset load'));
  }
  const normalized = normalizeGlbAssetInput(path);
  const resolved = resolveAssetUrl(normalized, { cdnBaseUrl });
  const existing = gltfPromiseCache.get(resolved);
  if (existing) return existing;

  const task = loadModel(resolved, AbortSignal.timeout(12_000)).catch((err) => {
    gltfPromiseCache.delete(resolved);
    throw err;
  });
  gltfPromiseCache.set(resolved, task);
  return task;
}

function cloneSingleMaterial(mat: THREE.Material): THREE.Material {
  const cloned = mat.clone();
  if (cloned instanceof THREE.MeshStandardMaterial && cloned.name === 'body') {
    cloned.userData.originalColor = cloned.color.clone();
  }
  return cloned;
}

function applyBodyTint(root: THREE.Object3D, colorNum: number | null): void {
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    for (const mat of Array.isArray(node.material) ? node.material : [node.material]) {
      if (!(mat instanceof THREE.MeshStandardMaterial) || !mat.userData.originalColor) continue;
      if (colorNum === null) mat.color.copy(mat.userData.originalColor as THREE.Color);
      else mat.color.setHex(colorNum);
    }
  });
}

function disposeClonedGlb(root: THREE.Object3D): void {
  const skeletons = new Set<THREE.Skeleton>();
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) skeletons.add((mesh as THREE.SkinnedMesh).skeleton);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      mat?.dispose();
    }
  });
  skeletons.forEach(skeleton => skeleton.dispose());
}

function prepareClonedGlb(source: THREE.Object3D): {
  cloned: THREE.Object3D;
  meshCount: number;
  skinnedMeshCount: number;
  boneCount: number;
  originalSize: THREE.Vector3;
} {
  const cloned = cloneSkinned(source);
  let meshCount = 0;
  let skinnedMeshCount = 0;
  let boneCount = 0;

  cloned.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) {
      boneCount += 1;
    }
    if ((obj as THREE.Mesh).isMesh) {
      meshCount += 1;
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Clone material per character instance so optional color tinting stays isolated per player
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => cloneSingleMaterial(m));
      } else if (mesh.material) {
        mesh.material = cloneSingleMaterial(mesh.material);
      }
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
        skinnedMeshCount += 1;
        // 避免骨骼动作超出绑定包围盒时触发视锥剔除闪隐
        mesh.frustumCulled = false;
      }
    }
  });

  cloned.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(cloned);
  const originalSize = new THREE.Vector3();
  rawBox.getSize(originalSize);

  return { cloned, meshCount, skinnedMeshCount, boneCount, originalSize };
}

function normalizeModelToHeight(model: THREE.Object3D, targetHeight: number): void {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  box.getSize(size);

  const safeH = Math.max(0.001, size.y);
  const scale = targetHeight / safeH;
  model.scale.multiplyScalar(scale);

  model.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(model);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);

  model.position.x -= scaledCenter.x;
  model.position.z -= scaledCenter.z;
  model.position.y -= scaledBox.min.y;
}

async function prepareCharacter(model: OriginalCharacterId) {
  const path = getSlotAssetPath(ORIGINAL_CHARACTERS[model].slot);
  if (!path) throw new Error(`${ORIGINAL_CHARACTERS[model].label}模型未配置路径`);
  const [source, motions, jogSource] = await Promise.all([loadCachedGlb(path), loadOriginalMotions(), loadJogMotion()]);
  const prepared = prepareClonedGlb(source.scene);
  const { cloned, skinnedMeshCount } = prepared;
  if (!skinnedMeshCount || !cloned.getObjectByName('mixamorigHips')) {
    disposeClonedGlb(cloned);
    throw new Error(`${ORIGINAL_CHARACTERS[model].label}模型缺少可用的角色骨骼`);
  }
  const { idle, walk } = synthesizeHumanoidIdleAndWalk(cloned, .61);
  let jumps = jumpClipCache.get(source.scene);
  if (!jumps) {
    jumps = buildCharacterJumps(cloned, idle);
    jumpClipCache.set(source.scene, jumps);
  }
  let jog: THREE.AnimationClip | undefined;
  if (jogSource) {
    try {
      const clip = jogSource.animations.find(clip => clip.name === 'Jog_InPlace');
      if (!clip) throw new Error('Jog_InPlace clip missing');
      jog = bindJog(jogSource.scene, clip, cloned);
    } catch (error) {
      console.error(`[JogMotion:${model}:${JOG_ASSET}] 绑定失败，正在使用旧动作（并非新慢跑）`, error);
    }
  }
  cloned.userData.locomotion = jog ? 'Jog_InPlace' : 'legacy-fallback';
  normalizeModelToHeight(cloned, CHARACTER_HEIGHT);
  return {
    ...prepared,
    motions: {
      ...motions,
      actions: { idle, walk, ...motions.actions, ...jumps, ...(jog ? { walk: jog, run: jog } : {}) },
      preview: [idle, ...(jog ? [jog] : []), walk, jumps.diceJump, motions.actions.run, jumps.jump, ...motions.preview, jumps.fall, jumps.land],
      diceImpact: DICE_IMPACT,
      footsteps: [(jog ?? walk).duration / 8, (jog ?? walk).duration * 5 / 8],
    },
  };
}

export async function inspectAndMountGlbPreview(
  model: OriginalCharacterId,
  mountParent: THREE.Object3D,
  initialRotDeg = 0,
  initialTintColor: number | null = null,
): Promise<GlbPreviewHandle> {
  const { cloned, meshCount, skinnedMeshCount, boneCount, originalSize, motions } = await prepareCharacter(model);
  if (initialTintColor !== null) applyBodyTint(cloned, initialTintColor);
  const holder = new THREE.Group();
  holder.rotation.y = THREE.MathUtils.degToRad(initialRotDeg);
  holder.add(cloned);
  mountParent.add(holder);

  const mixer = new THREE.AnimationMixer(cloned);
  let activeAction = mixer.clipAction(motions.actions.idle).play();
  let activeClipIndex = 0;
  return {
    report: {
      model,
      meshCount,
      skinnedMeshCount,
      boneCount,
      animationNames: motions.preview.map(clip => clip.name),
      originalSize: [
        Number(originalSize.x.toFixed(3)),
        Number(originalSize.y.toFixed(3)),
        Number(originalSize.z.toFixed(3)),
      ],
      normalizedHeight: CHARACTER_HEIGHT,
    },
    setRotationDeg(deg) {
      holder.rotation.y = THREE.MathUtils.degToRad(deg);
    },
    setTintColor(colorNum) {
      applyBodyTint(cloned, colorNum);
    },
    playClip(index) {
      const clip = motions.preview[index];
      if (!clip) return;
      const next = mixer.clipAction(clip);
      if (activeAction !== next) activeAction.fadeOut(.16);
      activeAction = next.reset().fadeIn(.16).play();
      activeClipIndex = index;
    },
    getActiveClipIndex: () => activeClipIndex,
    update(dt) {
      mixer.update(dt);
    },
    dispose() {
      mixer.stopAllAction();
      holder.removeFromParent();
      disposeClonedGlb(cloned);
    },
  };
}

export function attachCharacterGlb(
  model: OriginalCharacterId,
  mountParent: THREE.Object3D,
  initialTintColor: number | null,
  onMounted: (cloned: THREE.Object3D) => void,
): GlbAttachmentHandle {
  let pendingTint = initialTintColor;
  let currentState: CharacterMotion = 'idle';
  let mounted: THREE.Object3D | null = null;
  let animation: {
    mixer: THREE.AnimationMixer;
    actions: Record<CharacterMotion, THREE.AnimationAction>;
    footsteps: number[];
    diceImpact: number;
  } | null = null;
  let diceBlend: { outgoing: THREE.AnimationAction; elapsed: number; duration: number } | undefined;
  let disposed = false;

  const ready = prepareCharacter(model).then(({ cloned, motions }) => {
    if (disposed) {
      disposeClonedGlb(cloned);
      return;
    }
    if (pendingTint !== null) applyBodyTint(cloned, pendingTint);
    mounted = cloned;
    mountParent.add(cloned);
    onMounted(cloned);
    const mixer = new THREE.AnimationMixer(cloned);
    const actions = Object.fromEntries(
      Object.entries(motions.actions).map(([state, clip]) => [state, mixer.clipAction(clip)]),
    ) as Record<CharacterMotion, THREE.AnimationAction>;
    for (const action of [actions.diceJump, actions.jump, actions.land, actions.fall]) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    }
    actions[currentState].play();
    animation = { mixer, actions, footsteps: motions.footsteps, diceImpact: motions.diceImpact };
  });
  return {
    ready,
    get diceJumpExitTime() {
      return (animation?.actions.diceJump.getClip().duration ?? 0) * DICE_JUMP_BLEND.idleExitPhase;
    },
    update(dt, state, walkRate = 1, restartJump = false, fallBlend = .15) {
      if (!animation) {
        currentState = state;
        return;
      }
      const action = animation.actions[state];
      const previous = animation.actions[currentState];
      if (restartJump && currentState === 'jump' && state === 'jump') action.reset().setEffectiveWeight(1).play();
      if (currentState !== state && action !== previous) {
        if (diceBlend) {
          diceBlend.outgoing.stop();
          diceBlend = undefined;
        }
        const stoppingWalk = currentState === 'walk' && state === 'idle';
        if (stoppingWalk) previous.setEffectiveTimeScale(0);
        if (state === 'diceJump' || currentState === 'diceJump') {
          const duration = state === 'diceJump' ? DICE_JUMP_BLEND.enter : DICE_JUMP_BLEND.exit;
          diceBlend = { outgoing: previous, elapsed: 0, duration };
          previous.setEffectiveWeight(1);
          action.reset().setEffectiveWeight(0).play();
        } else {
          const duration = state === 'land' ? .035 : currentState === 'land' ? .08 : state === 'jump' ? .075 : currentState === 'jump' ? (state === 'fall' ? fallBlend : .20)
            : currentState === 'fall' ? .10 : state === 'walk' || stoppingWalk ? .16 : .14;
          action.reset().setEffectiveWeight(1).crossFadeFrom(previous, duration, false).play();
        }
      }
      currentState = state;
      if (state === 'walk' || state === 'run') action.setEffectiveTimeScale(Math.max(0, walkRate));
      if (diceBlend) {
        diceBlend.elapsed += dt;
        const weight = THREE.MathUtils.smoothstep(diceBlend.elapsed, 0, diceBlend.duration);
        action.setEffectiveWeight(weight);
        diceBlend.outgoing.setEffectiveWeight(1 - weight);
        if (weight === 1) {
          diceBlend.outgoing.stop();
          diceBlend = undefined;
        }
      }
      const from = action.time;
      animation.mixer.update(dt);
      if (state === 'walk' && animation.footsteps.some((time) => (
        action.time < from ? time > from || time <= action.time : time > from && time <= action.time
      ))) sound.step();
      if (state === 'diceJump' && from < animation.diceImpact && action.time >= animation.diceImpact) {
        return 'diceImpact';
      }
    },
    setTintColor(colorNum) {
      pendingTint = colorNum;
      if (mounted) applyBodyTint(mounted, colorNum);
    },
    dispose() {
      disposed = true;
      animation?.mixer.stopAllAction();
      animation = null;
      if (mounted) {
        mounted.removeFromParent();
        disposeClonedGlb(mounted);
        mounted = null;
      }
    },
  };
}

/** Optional board decoration with a procedural fallback. */
export function attachOptionalGlbSlot(
  slot: PropSlot,
  mountParent: THREE.Object3D,
  fallbackGroup: THREE.Object3D,
  targetHeight: number,
  rotY = 0,
): { ready: Promise<void>; update(dt: number): void; dispose(): void } {
  let mounted: THREE.Object3D | null = null;
  let mixer: THREE.AnimationMixer | null = null;
  let disposed = false;
  const path = getSlotAssetPath(slot);
  const ready = path
    ? loadCachedGlb(path).then(gltf => {
        if (disposed) return;
        const { cloned } = prepareClonedGlb(gltf.scene);
        normalizeModelToHeight(cloned, targetHeight);
        cloned.rotation.y += rotY;
        mounted = cloned;
        mountParent.add(cloned);
        fallbackGroup.visible = false;
        if (gltf.animations[0]) {
          mixer = new THREE.AnimationMixer(cloned);
          mixer.clipAction(gltf.animations[0]).play();
        }
      }).catch(error => console.warn(`[AssetSlot:${slot}] Falling back to procedural prop:`, error))
    : Promise.resolve();
  return {
    ready,
    update(dt) {
      mixer?.update(dt);
    },
    dispose() {
      disposed = true;
      mixer?.stopAllAction();
      mixer = null;
      if (mounted) {
        mounted.removeFromParent();
        disposeClonedGlb(mounted);
        mounted = null;
      }
    },
  };
}
