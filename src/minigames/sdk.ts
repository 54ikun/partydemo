/**
 * 小游戏插件契约。插件目录只依赖本文件、`kit/` 与 three，
 * 不导入棋盘、UI、大厅或联机模块；宿主通过 MinigameContext 注入场景与服务。
 */
import type * as THREE from 'three';
import type { CharacterRig } from '../game/lobbyCharacter';
import type { RealisticTextureBank } from '../game/pbrTextures';

export type { CharacterRig } from '../game/lobbyCharacter';
export type { CharacterMotion } from '../game/characterMotions';

/** 一名玩家在一帧内的操作意图。本机按键、AI 或将来的网络输入都归一为该结构。 */
export interface MinigameIntent {
  /** 归一化移动方向，向量长度不超过 1；+X 向右，+Z 朝向镜头。 */
  readonly moveX: number;
  readonly moveZ: number;
  readonly primary: boolean;
  readonly secondary: boolean;
}

export type MinigameAction = 'primary' | 'secondary';

/** local：本机输入；ai：插件自行驱动；remote：预留给服务端或其他客户端下发的意图。 */
export type MinigameControl = 'local' | 'ai' | 'remote';

export interface MinigamePlayer {
  readonly id: number;
  readonly name: string;
  readonly control: MinigameControl;
  readonly color: number;
  /** 本局内 0..n-1 的出场顺序，用于站位。 */
  readonly slot: number;
}

export type MinigameSfx =
  | 'click' | 'step' | 'keyPickup' | 'hit' | 'explosion' | 'heal'
  | 'chestFanfare' | 'laser' | 'rocket' | 'portal' | 'cannonFire' | 'jump';

/** survival：按淘汰先后排名；score：按 setScore 的分数排名。 */
export type MinigameScoring = 'survival' | 'score';

export interface MinigameManifest {
  /** 全局唯一，须与插件目录名一致，使用小写字母、数字和下划线。 */
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  /** 开场说明中的玩法目标，一两句即可。 */
  readonly goal: string;
  /** 桌面端 HUD 底部提示。 */
  readonly hint: string;
  readonly scoring: MinigameScoring;
  readonly durationSec: number;
  readonly minPlayers?: number;
  readonly maxPlayers?: number;
  /** 为 false 时不进入轮换；默认 true。 */
  readonly enabled?: boolean;
  /** 轮换顺序，数值小的先出场；默认 100。 */
  readonly order?: number;
  /** 声明使用的按键及显示名称。未声明的动作不显示触屏按钮。 */
  readonly actions?: Readonly<Partial<Record<MinigameAction, string>>>;
  /** 默认俯视镜头；会话可用 getCameraPose 覆盖。 */
  readonly camera?: { readonly height: number; readonly depth: number; readonly lookY: number };
}

/** 场地本地坐标，宿主负责换算到世界坐标。 */
export interface MinigameCameraPose {
  readonly position: THREE.Vector3;
  readonly lookAt: THREE.Vector3;
}

export interface MinigameContext {
  /** 场地根节点（本地坐标，原点为场地中心）。其下网格的几何体与材质归本局所有，结束时统一释放。 */
  readonly root: THREE.Group;
  readonly players: readonly MinigamePlayer[];
  readonly textures: RealisticTextureBank;
  readonly durationSec: number;
  /** 联机仅读取权威投影，插件不得推进模拟。 */
  readonly authority?: () => import('../domain/minigame-simulation.mjs').MinigameSimulation;
  /** 本局已进行的秒数。 */
  elapsed(): number;
  /** 本局可复现的随机数 [0, 1)。玩法随机请使用它而非 Math.random，便于将来服务端重放。 */
  random(): number;
  sfx(name: MinigameSfx): void;
  /** 生成玩家角色并放入场地。角色网格为共享资源，由宿主负责释放，不进入 root 的释放范围。 */
  spawnCharacter(playerId: number): CharacterRig;
  /** 提前移除并释放本局创建的临时对象（如炮弹）。 */
  disposeObject(object: THREE.Object3D): void;
  eliminate(playerId: number): void;
  isEliminated(playerId: number): boolean;
  setScore(playerId: number, score: number): void;
  /** 提前结束本局；未调用时由宿主在超时或仅剩一人存活（survival）时结束。 */
  finish(standings?: import('../domain/minigame-simulation.mjs').SimulationStanding[]): void;
}

export interface MinigameSession {
  /** intents 只包含 local / remote 玩家；ai 玩家由插件自行决策。 */
  update(dt: number, time: number, intents: ReadonlyMap<number, MinigameIntent>): void;
  getPlayerPosition?(playerId: number): readonly [number, number, number] | null;
  getCameraPose?(aspect: number): MinigameCameraPose | null;
  /** 释放 root 之外自行持有的资源；root 与角色由宿主处理。 */
  dispose?(): void;
}

export type MinigameFactory = (ctx: MinigameContext) => MinigameSession;

export function defineManifest(manifest: MinigameManifest): MinigameManifest {
  return manifest;
}

export function defineSession(factory: MinigameFactory): MinigameFactory {
  return factory;
}
