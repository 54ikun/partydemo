/**
 * 小游戏插件契约。插件目录只依赖本文件、`kit/` 与 three，
 * 不导入棋盘、UI、大厅或联机模块；宿主通过 MinigameContext 注入场景与服务。
 */
import type * as THREE from 'three';
import type { MinigameSimulation, SimulationIntent } from '../domain/minigame-simulation.mjs';
export type { SimulationContext, SimulationRules } from '../domain/minigame-simulation.mjs';
import type { CharacterRig } from '../game/lobbyCharacter';
import type { RealisticTextureBank } from '../game/pbrTextures';
import type { SoundClip } from '../game/sound';
import type { ThirdPersonCamera } from './kit/thirdPerson';

export type { CharacterRig } from '../game/lobbyCharacter';
export type { CharacterMotion } from '../game/characterMotions';
export type { SoundClip } from '../game/sound';

/** 单位圆内的移动向量（+Z 朝镜头）；aimX/Z 预留给瞄准来源。primary/secondary 表示按住，
 * Pressed/Released 仅当前逻辑帧有效，帧间短按可同时为真。 */
export type MinigameIntent = SimulationIntent;
export type { WireIntent } from '../domain/minigame-simulation.mjs';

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
export type MinigameInputLayout = 'move' | 'move_actions' | 'action';

/** manifest.json is shared with Node. Only legacy client registrations may omit defaults. */
export interface MinigameManifest {
  /** 全局唯一，须与插件目录名一致，使用小写字母、数字和下划线。 */
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  /** 开场说明中的玩法目标，一两句即可。 */
  readonly goal: string;
  /** 开场说明中的操作提示、计分规则。 */
  readonly hint: string;
  readonly rules?: string;
  /** 单人练习专用文案。省略时复用通用说明，不影响练习入口或正式局人数。 */
  readonly practice?: { readonly goal: string; readonly rules: string };
  readonly actionHints?: Readonly<Partial<Record<MinigameAction, string>>>;
  readonly scoring: MinigameScoring;
  readonly tieBreak?: 'finish_then_board';
  /** 淘汰赛按场内事件倒计时，durationSec 仅作为逻辑异常保护上界。 */
  readonly timer?: 'elimination';
  readonly durationSec: number;
  readonly version: number;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly enabled: boolean;
  readonly order: number;
  readonly inputLayout: MinigameInputLayout;
  /** 无摇杆双键布局的左键。只调整屏幕位置，不改变动作或键盘映射。 */
  readonly leftAction?: MinigameAction;
  /** 声明使用的按键及显示名称。未声明的动作不显示触屏按钮。 */
  readonly actions?: Readonly<Partial<Record<MinigameAction, string>>>;
  /** 默认俯视镜头；会话可用 getCameraPose 覆盖。 */
  readonly camera?: { readonly height: number; readonly depth: number; readonly lookY: number };
}

type LegacyDefaults = 'version' | 'minPlayers' | 'maxPlayers' | 'enabled' | 'order' | 'inputLayout';
export type LegacyManifest = Omit<MinigameManifest, LegacyDefaults> & Partial<Pick<MinigameManifest, LegacyDefaults>>;

/** 场地本地坐标，宿主负责换算到世界坐标。 */
export interface MinigameCameraPose {
  readonly position: THREE.Vector3;
  readonly lookAt: THREE.Vector3;
  /** 可选的镜头倍率，离开小游戏恢复为 1。 */
  readonly zoom?: number;
  /** 指定可见场地高度时使用正交投影，前后排保持相同比例。 */
  readonly orthographicHeight?: number;
}

type Snapshot<T> = { readonly [K in keyof T]: Snapshot<T[K]> };
export type MinigameEvent =
  | { readonly type: 'eliminated'; readonly playerId: number; readonly tick: number }
  | { readonly type: 'ended'; readonly tick: number };

export interface MinigameFrame<Arena extends object = object> {
  readonly state: Snapshot<MinigameSimulation & Arena>;
  readonly events: readonly MinigameEvent[];
}

export interface MinigamePresentationContext {
  /** 场地根节点（本地坐标，原点为场地中心）。其下网格的几何体与材质归本局所有，结束时统一释放。 */
  readonly root: THREE.Group;
  readonly players: readonly MinigamePlayer[];
  readonly textures: RealisticTextureBank;
  readonly durationSec: number;
  readonly networked: boolean;
  /** 本局退出或失败时中断异步工作，释放自有计时器和监听。 */
  readonly signal: AbortSignal;
  onDispose(cleanup: () => void): void;
  /** 本局已进行的秒数。 */
  elapsed(): number;
  /** 仅供特效使用，与规则随机流隔离。 */
  random(): number;
  sfx(effect: MinigameSfx | SoundClip): void;
  /** 生成玩家角色并放入场地。角色网格为共享资源，由宿主负责释放，不进入 root 的释放范围。 */
  spawnCharacter(playerId: number): CharacterRig;
  /** 提前移除并释放本局创建的临时对象（如炮弹）。 */
  disposeObject(object: THREE.Object3D): void;
}

/** 仅为旧版 defineSession 保留，纯表现插件不接收规则写接口。 */
export interface MinigameContext extends MinigamePresentationContext {
  readonly authority?: () => MinigameSimulation;
  eliminate(playerId: number): void;
  isEliminated(playerId: number): boolean;
  setScore(playerId: number, score: number): void;
  /** 提前结束本局；未调用时由宿主在超时或仅剩一人存活（survival）时结束。 */
  finish(standings?: import('../domain/minigame-simulation.mjs').SimulationStanding[]): void;
}

interface SessionHooks {
  /** 每局独立的本机第三人称镜头；启用后由宿主处理拖动和输入方向换算。 */
  readonly thirdPerson?: ThirdPersonCamera;
  /** 与角色一起等候，场景未就绪前不能开始计时。 */
  readonly ready?: Promise<void>;
  getPlayerPosition?(playerId: number): readonly [number, number, number] | null;
  getCameraPose?(aspect: number, preview: boolean): MinigameCameraPose | null;
  /** 释放 root 之外自行持有的资源；root 与角色由宿主处理。 */
  dispose?(): void;
}

export interface MinigameSession extends SessionHooks {
  update(dt: number, time: number, intents: ReadonlyMap<number, MinigameIntent>): void;
}

export interface MinigamePresentation<Arena extends object = object> extends SessionHooks {
  /** Scene-aligned choices replace the pad and clock, using only the existing movement channels. */
  readonly choicePanel?: {
    readonly element: HTMLElement;
    readonly direction: Pick<MinigameIntent, 'moveX' | 'moveZ'>;
  };
  /** 仅播放演示，不推进真实模拟或消费输入。 */
  preview?(dt: number, time: number): void;
  present(dt: number, time: number, frame: MinigameFrame<Arena>): void;
}

export type MinigameFactory = (ctx: MinigameContext) => MinigameSession | MinigamePresentation;

export function definePresentation<Arena extends object = object>(factory: (ctx: MinigamePresentationContext) => MinigamePresentation<Arena>) {
  // 旧入口需要这些字段，但表现层不能取得权威对象或写入规则。
  return ({ authority, eliminate, isEliminated, setScore, finish, ...view }: MinigameContext) => factory(view);
}

export function defineManifest(manifest: LegacyManifest): LegacyManifest {
  return manifest;
}

export function defineSession(factory: MinigameFactory): MinigameFactory {
  return factory;
}
