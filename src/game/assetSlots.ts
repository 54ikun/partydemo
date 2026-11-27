import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import rawAssets from '../../configs/assets.json';
import runtimeMeta from '../../game-runtime.json';
import { resolveAssetUrl } from '../../runtime/lightgame/1.1.0/tools/assets.mjs';
import { loadGlbModel } from '../../runtime/lightgame/1.1.0/tools/glb.mjs';
import { synthesizeHumanoidClips, type CharacterAnimState } from './skeletonAnimations';

export type { CharacterAnimState };

// Craft export-config resource slot declarations (fill configs/assets.json with local or cloud .glb paths to hot-swap models & animations)
// @slot skeletalmesh characterBase
// @slot skeletalmesh characterPirate
// @slot skeletalmesh characterSailor
// @slot skeletalmesh characterCaptain
// @slot skeletalmesh characterRanger
// @slot animation animIdle
// @slot animation animWalk
// @slot animation animJump
// @slot model propChest
// @slot model propCannon
// @slot model propHouse
// @slot model propWeaponCache

export type ModelSlotKey =
  | 'characterBase'
  | 'characterPirate'
  | 'characterSailor'
  | 'characterCaptain'
  | 'characterRanger'
  | 'animIdle'
  | 'animWalk'
  | 'animJump'
  | 'propChest'
  | 'propCannon'
  | 'propHouse'
  | 'propWeaponCache';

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

export interface GlbAttachmentHandle {
  readonly ready: Promise<void>;
  update(dt: number, state: CharacterAnimState): void;
  setTintColor(colorNum: number | null): void;
  dispose(): void;
}

export interface GlbInspectionReport {
  sourcePath: string;
  resolvedUrl: string;
  meshCount: number;
  skinnedMeshCount: number;
  boneCount: number;
  animationNames: string[];
  animationSource: 'external' | 'embedded' | 'synthesized' | 'none';
  originalSize: [number, number, number];
  normalizedHeight: number;
  usableInGame: boolean;
  notes: string[];
}

export interface GlbPreviewHandle {
  report: GlbInspectionReport;
  setRotationDeg(deg: number): void;
  setTintColor(colorNum: number | null): void;
  playClip(index: number): void;
  playState(state: CharacterAnimState): void;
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
let runtimeCharacterBasePath = '';
let runtimeCharacterBaseRotY = 0;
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

export function normalizeGlbAssetInput(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return '';
  return /^(?:https?:\/\/|blob:|data:|\/Game\/|Game\/|\/Glb\/|Glb\/|assets\/|\.\.?\/)/i.test(trimmed)
    ? trimmed
    : `Game/${trimmed.replace(/^\/+/, '')}`;
}

export function setRuntimeCharacterBaseOverride(rawPath: string, rotDeg = 0): void {
  runtimeCharacterBasePath = rawPath.trim();
  runtimeCharacterBaseRotY = THREE.MathUtils.degToRad(rotDeg);
}

export function getRuntimeCharacterBaseOverride(): { path: string; rotDeg: number } {
  return {
    path: runtimeCharacterBasePath,
    rotDeg: Math.round(THREE.MathUtils.radToDeg(runtimeCharacterBaseRotY)),
  };
}

export function getSlotAssetPath(slot: ModelSlotKey): string {
  const raw = assetsMap[slot];
  return typeof raw === 'string' ? raw.trim() : '';
}

function isCharacterSlot(slot: ModelSlotKey): boolean {
  return (
    slot === 'characterPirate' ||
    slot === 'characterSailor' ||
    slot === 'characterCaptain' ||
    slot === 'characterRanger'
  );
}

/** Resolve either a runtime preview override, a per-character slot, or the shared characterBase fallback slot. */
export function getEffectiveSlotAssetPath(slot: ModelSlotKey): string {
  if (isCharacterSlot(slot) && runtimeCharacterBasePath) {
    return runtimeCharacterBasePath;
  }
  const direct = getSlotAssetPath(slot);
  if (direct) return direct;
  if (isCharacterSlot(slot)) {
    return getSlotAssetPath('characterBase');
  }
  return '';
}

export function loadCachedGlb(path: string): Promise<GLTF> {
  if (!activeRenderer) {
    return Promise.reject(new Error('Renderer not bound before GLB asset load'));
  }
  const normalized = normalizeGlbAssetInput(path);
  const resolved = resolveAssetUrl(normalized, { cdnBaseUrl });
  const existing = gltfPromiseCache.get(resolved);
  if (existing) return existing;

  const task = loadGlbModel<GLTF>(THREE, activeRenderer, resolved, {
    lod: 0,
    signal: AbortSignal.timeout(12_000),
  }).catch((err) => {
    gltfPromiseCache.delete(resolved);
    throw err;
  });
  gltfPromiseCache.set(resolved, task);
  return task;
}

function cloneSingleMaterial(mat: THREE.Material): THREE.Material {
  const cloned = mat.clone();
  const std = cloned as THREE.MeshStandardMaterial;
  if (std.color && !cloned.userData.__origColor) {
    cloned.userData.__origColor = std.color.clone();
  }
  if (std.emissive && !cloned.userData.__origEmissive) {
    cloned.userData.__origEmissive = std.emissive.clone();
    cloned.userData.__origEmissiveIntensity = std.emissiveIntensity ?? 1;
  }
  return cloned;
}

export function applyObjectColorTint(root: THREE.Object3D, colorNum: number | null): void {
  let tint: THREE.Color | null = null;
  let emissiveTint: THREE.Color | null = null;
  if (colorNum !== null) {
    // Compensate for the warm peach baseColorTexture of 基础模型.glb (~0.94, 0.78, 0.66)
    // so cool hues (Cobalt Blue, Emerald, Aqua, Amethyst) render vibrant and true-to-swatch.
    const raw = new THREE.Color(colorNum);
    const hsl = { h: 0, s: 0, l: 0 };
    raw.getHSL(hsl);
    const vivid = new THREE.Color().setHSL(hsl.h, Math.min(1, hsl.s * 1.12), Math.min(0.68, hsl.l * 1.06));
    tint = new THREE.Color(
      Math.min(1.35, vivid.r / 0.94),
      Math.min(1.35, vivid.g / 0.78),
      Math.min(1.55, vivid.b / 0.64),
    );
    emissiveTint = vivid.clone().multiplyScalar(0.28);
  }

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const std = mat as THREE.MeshStandardMaterial;
      if (tint) {
        if (std.color) std.color.copy(tint);
        if (std.emissive && emissiveTint) {
          std.emissive.copy(emissiveTint);
          std.emissiveIntensity = 0.32;
        }
      } else {
        if (std.color && mat.userData.__origColor) {
          std.color.copy(mat.userData.__origColor as THREE.Color);
        }
        if (std.emissive && mat.userData.__origEmissive) {
          std.emissive.copy(mat.userData.__origEmissive as THREE.Color);
          std.emissiveIntensity =
            typeof mat.userData.__origEmissiveIntensity === 'number'
              ? mat.userData.__origEmissiveIntensity
              : 1;
        }
      }
      mat.needsUpdate = true;
    }
  });
}

function disposeClonedMaterials(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      mat?.dispose();
    }
  });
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
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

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

async function tryLoadExternalAnimClip(slot: 'animIdle' | 'animWalk' | 'animJump', fallbackName: string): Promise<THREE.AnimationClip | null> {
  const path = getSlotAssetPath(slot);
  if (!path) return null;
  try {
    const gltf = await loadCachedGlb(path);
    const clip = gltf.animations?.[0];
    if (!clip) return null;
    const cloned = clip.clone();
    cloned.name = fallbackName;
    return cloned;
  } catch (err) {
    console.warn(`[AssetSlot:${slot}] External animation clip load failed, using fallback:`, err);
    return null;
  }
}

async function resolveCharacterClips(
  cloned: THREE.Object3D,
  embeddedClips: THREE.AnimationClip[],
): Promise<{
  idle: THREE.AnimationClip | null;
  walk: THREE.AnimationClip | null;
  jump: THREE.AnimationClip | null;
  allClips: THREE.AnimationClip[];
  source: 'external' | 'embedded' | 'synthesized' | 'none';
}> {
  const [extIdle, extWalk, extJump] = await Promise.all([
    tryLoadExternalAnimClip('animIdle', 'Idle'),
    tryLoadExternalAnimClip('animWalk', 'Walk'),
    tryLoadExternalAnimClip('animJump', 'Jump'),
  ]);

  const synth = synthesizeHumanoidClips(cloned);

  const findEmbedded = (re: RegExp) => embeddedClips.find((c) => re.test(c.name)) ?? null;
  const embIdle = findEmbedded(/idle|stand|breath/i) ?? embeddedClips[0] ?? null;
  const embWalk = findEmbedded(/walk|run|move|jog/i) ?? null;
  const embJump = findEmbedded(/jump|hop|leap|air/i) ?? null;

  const idle = extIdle ?? embIdle ?? synth?.idle ?? null;
  const walk = extWalk ?? embWalk ?? synth?.walk ?? idle;
  const jump = extJump ?? embJump ?? synth?.jump ?? walk ?? idle;

  const unique: THREE.AnimationClip[] = [];
  const pushUnique = (c: THREE.AnimationClip | null) => {
    if (c && !unique.includes(c)) unique.push(c);
  };
  pushUnique(idle);
  pushUnique(walk);
  pushUnique(jump);
  for (const c of embeddedClips) pushUnique(c);

  const source: 'external' | 'embedded' | 'synthesized' | 'none' =
    extIdle || extWalk || extJump
      ? 'external'
      : embeddedClips.length > 0
        ? 'embedded'
        : synth
          ? 'synthesized'
          : 'none';

  return { idle, walk, jump, allClips: unique, source };
}

/**
 * Inspect and mount a candidate SkeletalMesh/GLB onto a live 3D preview anchor.
 * Works with Craft cloud paths (e.g. Game/资产/.../基础模型.glb), http(s) URLs, or local blob: URLs.
 */
export async function inspectAndMountGlbPreview(
  rawPath: string,
  mountParent: THREE.Object3D,
  targetHeight = 1.88,
  initialRotDeg = 0,
  initialTintColor: number | null = null,
): Promise<GlbPreviewHandle> {
  if (!activeRenderer) {
    throw new Error('3D 渲染器尚未初始化');
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error('模型路径为空');
  }
  const normalizedInput = normalizeGlbAssetInput(trimmed);
  const resolvedUrl = resolveAssetUrl(normalizedInput, { cdnBaseUrl });
  const gltf = await loadGlbModel<GLTF>(THREE, activeRenderer, resolvedUrl, { lod: 0 });
  const { cloned, meshCount, skinnedMeshCount, boneCount, originalSize } = prepareClonedGlb(gltf.scene);
  normalizeModelToHeight(cloned, targetHeight);

  if (initialTintColor !== null) {
    applyObjectColorTint(cloned, initialTintColor);
  }

  const holder = new THREE.Group();
  holder.add(cloned);
  holder.rotation.y = THREE.MathUtils.degToRad(initialRotDeg);
  mountParent.add(holder);

  const resolvedAnims = await resolveCharacterClips(cloned, gltf.animations ?? []);
  const animations = resolvedAnims.allClips;
  const animationNames = animations.map((c, idx) => c.name || `Clip_${idx}`);
  const mixer = animations.length > 0 ? new THREE.AnimationMixer(cloned) : null;
  let activeAction: THREE.AnimationAction | null = null;
  let activeClipIndex = 0;

  if (mixer && animations.length > 0) {
    activeAction = mixer.clipAction(animations[0]);
    activeAction.play();
  }

  const notes: string[] = [];
  if (skinnedMeshCount > 0 && boneCount > 0) {
    notes.push(`已识别为标准骨骼蒙皮模型（${skinnedMeshCount} 个 SkinnedMesh，${boneCount} 根骨骼），可直接接入角色槽位。`);
  } else if (meshCount > 0) {
    notes.push(`加载成功，但未检测到 SkinnedMesh 蒙皮（普通网格 ${meshCount} 个），可作为静态角色或道具使用。`);
  } else {
    notes.push('模型中未检测到可渲染网格，请检查导出文件。');
  }

  if (resolvedAnims.source === 'external') {
    notes.push(`已从外部动画槽位（animIdle/animWalk/animJump）挂载 ${animations.length} 条骨骼动作：${animationNames.join('、')}。`);
  } else if (resolvedAnims.source === 'embedded') {
    notes.push(`自带 ${animations.length} 条骨骼动画轨道：${animationNames.slice(0, 6).join('、')}。`);
  } else if (resolvedAnims.source === 'synthesized') {
    notes.push(`已为这 ${boneCount} 根骨骼自动装配标准人形 Idle / Walk / Jump 骨骼动作（支持在下方一键试播，亦可在 configs/assets.json 绑定外部 animIdle/animWalk/animJump 覆写）。`);
  } else {
    notes.push('未检测到兼容骨骼动画轨道。');
  }

  const report: GlbInspectionReport = {
    sourcePath: trimmed,
    resolvedUrl,
    meshCount,
    skinnedMeshCount,
    boneCount,
    animationNames,
    animationSource: resolvedAnims.source,
    originalSize: [
      Number(originalSize.x.toFixed(3)),
      Number(originalSize.y.toFixed(3)),
      Number(originalSize.z.toFixed(3)),
    ],
    normalizedHeight: targetHeight,
    usableInGame: meshCount > 0,
    notes,
  };

  const playClipByIndex = (index: number) => {
    if (!mixer || !animations[index]) return;
    const next = mixer.clipAction(animations[index]);
    if (activeAction && activeAction !== next) {
      activeAction.fadeOut(0.16);
    }
    next.reset().fadeIn(0.16).play();
    activeAction = next;
    activeClipIndex = index;
  };

  return {
    report,
    setRotationDeg(deg: number) {
      holder.rotation.y = THREE.MathUtils.degToRad(deg);
    },
    setTintColor(colorNum: number | null) {
      applyObjectColorTint(cloned, colorNum);
    },
    playClip: playClipByIndex,
    playState(state: CharacterAnimState) {
      const target =
        state === 'idle'
          ? resolvedAnims.idle
          : state === 'walk'
            ? resolvedAnims.walk
            : resolvedAnims.jump;
      if (!target) return;
      const idx = animations.indexOf(target);
      if (idx >= 0) playClipByIndex(idx);
    },
    getActiveClipIndex() {
      return activeClipIndex;
    },
    update(dt: number) {
      mixer?.update(dt);
    },
    dispose() {
      mixer?.stopAllAction();
      disposeClonedMaterials(cloned);
      if (holder.parent) holder.parent.remove(holder);
    },
  };
}

/**
 * Attempt to load and mount a user-supplied GLB model for the given slot.
 * Supports Idle / Walk / Jump skeletal animations (external AnimSequence slots, embedded clips,
 * or 25-bone synthesized humanoid clips) + optional per-player color tinting.
 */
export function attachOptionalGlbSlot(
  slot: ModelSlotKey,
  mountParent: THREE.Object3D,
  fallbackGroup: THREE.Object3D,
  targetHeight: number,
  rotY = 0,
  initialTintColor: number | null = null,
): GlbAttachmentHandle {
  let mixer: THREE.AnimationMixer | null = null;
  let idleAction: THREE.AnimationAction | null = null;
  let walkAction: THREE.AnimationAction | null = null;
  let jumpAction: THREE.AnimationAction | null = null;
  let currentMode: CharacterAnimState = 'idle';
  let mountedRoot: THREE.Object3D | null = null;
  let clonedModel: THREE.Object3D | null = null;
  let pendingTint: number | null = initialTintColor;
  let disposed = false;

  const configuredPath = getEffectiveSlotAssetPath(slot);
  const extraRotY = isCharacterSlot(slot) && runtimeCharacterBasePath ? runtimeCharacterBaseRotY : 0;
  const ready = configuredPath
    ? loadCachedGlb(configuredPath)
      .then(async (gltf) => {
        if (disposed) return;
        const { cloned } = prepareClonedGlb(gltf.scene);
        normalizeModelToHeight(cloned, targetHeight);
        cloned.rotation.y += rotY + extraRotY;

        if (pendingTint !== null) {
          applyObjectColorTint(cloned, pendingTint);
        }

        const resolvedAnims = isCharacterSlot(slot)
          ? await resolveCharacterClips(cloned, gltf.animations ?? [])
          : {
              idle: gltf.animations?.[0] ?? null,
              walk: gltf.animations?.[0] ?? null,
              jump: gltf.animations?.[0] ?? null,
              allClips: gltf.animations ?? [],
              source: (gltf.animations?.length ? 'embedded' : 'none') as 'embedded' | 'none',
            };

        if (disposed) {
          disposeClonedMaterials(cloned);
          return;
        }

        clonedModel = cloned;
        mountedRoot = new THREE.Group();
        mountedRoot.add(cloned);
        mountParent.add(mountedRoot);
        fallbackGroup.visible = false;

        if (resolvedAnims.allClips.length > 0) {
          mixer = new THREE.AnimationMixer(cloned);
          idleAction = resolvedAnims.idle ? mixer.clipAction(resolvedAnims.idle) : null;
          walkAction = resolvedAnims.walk ? mixer.clipAction(resolvedAnims.walk) : idleAction;
          jumpAction = resolvedAnims.jump ? mixer.clipAction(resolvedAnims.jump) : walkAction ?? idleAction;
          const initialAction =
            currentMode === 'jump'
              ? jumpAction ?? idleAction
              : currentMode === 'walk'
                ? walkAction ?? idleAction
                : idleAction;
          initialAction?.play();
        }
      })
      .catch((err) => {
        console.warn(`[AssetSlot:${slot}] Falling back to procedural PBR mesh:`, err);
      })
    : Promise.resolve();

  return {
    ready,
    update(dt: number, state: CharacterAnimState) {
      if (!mixer) {
        currentMode = state;
        return;
      }
      if (state !== currentMode) {
        const pickAction = (s: CharacterAnimState) =>
          s === 'jump' ? jumpAction ?? walkAction ?? idleAction : s === 'walk' ? walkAction ?? idleAction : idleAction;
        const from = pickAction(currentMode);
        const to = pickAction(state);
        if (to && to !== from) {
          to.reset().fadeIn(0.15).play();
          from?.fadeOut(0.15);
        }
        currentMode = state;
      }
      mixer.update(dt);
    },
    setTintColor(colorNum: number | null) {
      pendingTint = colorNum;
      if (clonedModel) {
        applyObjectColorTint(clonedModel, colorNum);
      }
    },
    dispose() {
      disposed = true;
      if (mixer) {
        mixer.stopAllAction();
        mixer = null;
      }
      if (clonedModel) {
        disposeClonedMaterials(clonedModel);
        clonedModel = null;
      }
      if (mountedRoot && mountedRoot.parent) {
        mountedRoot.parent.remove(mountedRoot);
      }
      mountedRoot = null;
    },
  };
}
