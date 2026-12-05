import * as THREE from 'three';
import { rankMinigame } from '../domain/minigame-ranking.mjs';
import { createLobbyCharacter, type CharacterRig } from '../game/lobbyCharacter';
import { getRealisticTextureBank } from '../game/pbrTextures';
import { sound } from '../game/sound';
import type { MinigameId, MinigameStanding, PlayerState } from '../game/types';
import { LocalMinigameInput, type MinigameTouchControl } from './input';
import { getLoadedMinigame, getMinigameManifest } from './registry';
import type {
  MinigameAction, MinigameContext, MinigameIntent, MinigameManifest, MinigamePlayer, MinigameSession,
} from './sdk';

const DEFAULT_CAMERA = { height: 12.8, depth: 12.2, lookY: 0.4 };
const ACTIONS: readonly MinigameAction[] = ['primary', 'secondary'];

export interface MinigameStartOptions {
  durationSec?: number;
  seed?: number;
  authority?: () => import('../domain/minigame-simulation.mjs').MinigameSimulation;
  sendInput?: (intent: MinigameIntent) => void;
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 只释放场地内网格自有的几何体和材质；纹理来自共享贴图库，不在此释放。 */
function disposeTree(root: THREE.Object3D): void {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) return;
    object.geometry.dispose();
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
  });
}

/** 小游戏宿主：编排插件会话的生命周期、输入、计时、名次与资源归属。 */
export class MinigameHost {
  public readonly group = new THREE.Group();
  public readonly origin = new THREE.Vector3(0, 0, -64);

  private readonly arena = new THREE.Group();
  private readonly actors = new THREE.Group();
  private readonly input = new LocalMinigameInput();
  private readonly rigs = new Map<number, CharacterRig>();
  private readonly playerStates = new Map<number, PlayerState>();
  private readonly eliminatedAt = new Map<number, number>();
  private readonly scores = new Map<number, number>();
  private readonly intents = new Map<number, MinigameIntent>();
  private manifest: MinigameManifest | null = null;
  private session: MinigameSession | null = null;
  private players: MinigamePlayer[] = [];
  private generation = 0;
  private running = false;
  private finishRequested = false;
  private simulationStandings: import('../domain/minigame-simulation.mjs').SimulationStanding[] | null = null;
  private elapsed = 0;
  private duration = 16;
  private networkOptions: MinigameStartOptions = {};
  private inputBudget = 0;
  private onComplete: ((standings: MinigameStanding[]) => void) | null = null;

  public readonly releaseKeys = () => this.input.release();

  constructor(scene: THREE.Scene) {
    this.group.position.copy(this.origin);
    this.group.visible = false;
    this.group.add(this.arena, this.actors);
    scene.add(this.group);
  }

  public getActiveId(): MinigameId | null {
    return this.manifest?.id ?? null;
  }

  public getTimeLeft(): number {
    return Math.max(0, Number((this.duration - this.elapsed).toFixed(1)));
  }

  public getAliveCount(): number {
    return this.players.length - this.eliminatedAt.size;
  }

  public getLocalScore(): number {
    const local = this.players.find((p) => p.control === 'local');
    return local ? this.scores.get(local.id) ?? 0 : 0;
  }

  public getHumanPosition(): [number, number, number] | null {
    const local = this.players.find((p) => p.control === 'local');
    const position = local ? this.session?.getPlayerPosition?.(local.id) : null;
    return position ? [position[0], position[1], position[2]] : null;
  }

  public getCameraPose(aspect: number): { pos: THREE.Vector3; lookAt: THREE.Vector3 } {
    const custom = this.session?.getCameraPose?.(aspect);
    if (custom) return { pos: custom.position.clone().add(this.origin), lookAt: custom.lookAt.clone().add(this.origin) };
    const cam = this.manifest?.camera ?? DEFAULT_CAMERA;
    const lookAt = this.origin.clone().add(new THREE.Vector3(0, cam.lookY, 0));
    const fit = Math.max(1, 0.98 / aspect);
    const pos = lookAt.clone().add(new THREE.Vector3(0, cam.height, cam.depth).multiplyScalar(fit));
    return { pos, lookAt };
  }

  public setTouchControl(control: MinigameTouchControl, held: boolean): void {
    this.input.setTouchControl(control, held);
  }

  public start(
    id: MinigameId,
    players: PlayerState[],
    onComplete: (standings: MinigameStanding[]) => void,
    options: MinigameStartOptions = {},
  ): void {
    this.clearArena();
    this.networkOptions = options;
    this.inputBudget = 0;
    const manifest = getMinigameManifest(id);
    if (!manifest) throw new Error(`未注册的小游戏：${id}`);
    this.manifest = manifest;
    this.duration = options.durationSec ?? manifest.durationSec;
    this.elapsed = 0;
    this.running = true;
    this.finishRequested = false;
    this.simulationStandings = null;
    this.onComplete = onComplete;
    this.group.visible = true;
    this.players = players.map((p, slot) => ({ id: p.id, name: p.name, control: p.isHuman ? 'local' : options.authority ? 'remote' : 'ai', color: p.colorNum, slot }));
    for (const p of players) this.playerStates.set(p.id, p);
    this.input.setActive(true, ACTIONS.filter((action) => manifest.actions?.[action]));

    const factory = getLoadedMinigame(id);
    try {
      if (!factory) throw new Error('会话代码尚未预载');
      this.session = factory(this.createContext(options.seed ?? (Math.random() * 2 ** 32) >>> 0));
    } catch (error) {
      console.error(`[minigames] ${id} 启动失败，本局直接结算`, error);
      this.session = null;
    }
  }

  private createContext(seed: number): MinigameContext {
    const token = this.generation;
    const live = () => token === this.generation && this.running;
    const known = (id: number) => this.playerStates.has(id);
    return {
      root: this.arena,
      players: this.players,
      textures: getRealisticTextureBank(),
      durationSec: this.duration,
      authority: this.networkOptions.authority,
      elapsed: () => this.elapsed,
      random: createRandom(seed),
      sfx: (name) => { if (live()) sound[name](); },
      spawnCharacter: (id) => {
        const player = this.playerStates.get(id);
        if (token !== this.generation || !player) throw new Error(`无效的角色请求：${id}`);
        const previous = this.rigs.get(id);
        previous?.root.removeFromParent();
        previous?.dispose();
        const rig = createLobbyCharacter(player.colorNum, player.partyLook);
        rig.setHighlight(player.isHuman);
        this.actors.add(rig.root);
        this.rigs.set(id, rig);
        return rig;
      },
      disposeObject: (object) => {
        object.removeFromParent();
        disposeTree(object);
      },
      eliminate: (id) => {
        if (live() && known(id) && !this.eliminatedAt.has(id)) this.eliminatedAt.set(id, this.elapsed);
      },
      isEliminated: (id) => this.eliminatedAt.has(id),
      setScore: (id, score) => {
        if (live() && known(id) && Number.isFinite(score)) this.scores.set(id, score);
      },
      finish: (standings) => { if (live()) { this.finishRequested = true; this.simulationStandings = standings ?? null; } },
    };
  }

  public update(dt: number, totalTime: number): void {
    if (!this.running || !this.manifest) return;
    const step = Math.min(dt, 0.05);
    if (this.networkOptions.authority) {
      const state = this.networkOptions.authority();
      this.elapsed = state.elapsed;
      this.eliminatedAt.clear();
      for (const p of state.players) if (!p.alive) this.eliminatedAt.set(p.id, p.eliminatedAt);
      this.inputBudget += step;
      if (this.inputBudget >= 0.1) {
        this.inputBudget %= 0.1;
        this.networkOptions.sendInput?.(this.input.read(true));
      }
      this.session?.update(step, totalTime, new Map());
      return;
    }
    this.elapsed += step;
    if (this.session && !this.finishRequested) {
      this.intents.clear();
      const local = this.input.read(this.manifest.id === 'cannon_circle' || this.manifest.id === 'breaking_blocks');
      for (const p of this.players) if (p.control === 'local') this.intents.set(p.id, local);
      try {
        this.session.update(step, totalTime, this.intents);
      } catch (error) {
        console.error(`[minigames] ${this.manifest.id} 运行出错，提前结算`, error);
        this.finishRequested = true;
      }
    }
    const lastStanding = this.getAliveCount() <= (this.manifest.scoring === 'survival' ? 1 : 0);
    const sharedSimulation = this.manifest.id === 'cannon_circle' || this.manifest.id === 'breaking_blocks';
    if (!this.session || this.finishRequested || (!sharedSimulation && (lastStanding || this.elapsed >= this.duration))) this.finish();
  }

  private finish(): void {
    if (!this.running || !this.manifest) return;
    this.running = false;
    this.input.setActive(false);
    const ranks = this.simulationStandings ?? rankMinigame(
      this.players.map((p) => ({ playerId: p.id, eliminatedAt: this.eliminatedAt.get(p.id) ?? -1, score: this.scores.get(p.id) })),
      this.manifest.scoring,
      this.elapsed,
    );
    this.onComplete?.(ranks.map((r) => ({ ...r, keysAwarded: 0, itemAwarded: null })));
  }

  public async ready(): Promise<void> {
    if (!this.session) throw new Error('小游戏会话加载失败');
    await Promise.all([...this.rigs.values()].map(rig => rig.ready));
  }

  public stopAndHide(): void {
    this.running = false;
    this.group.visible = false;
    this.clearArena();
  }

  private clearArena(): void {
    this.generation += 1;
    this.input.setActive(false);
    try {
      this.session?.dispose?.();
    } catch (error) {
      console.error('[minigames] 会话释放出错', error);
    }
    this.session = null;
    for (const rig of this.rigs.values()) rig.dispose();
    this.rigs.clear();
    disposeTree(this.arena);
    this.arena.clear();
    this.actors.clear();
    this.playerStates.clear();
    this.eliminatedAt.clear();
    this.scores.clear();
    this.players = [];
  }

  public dispose(): void {
    this.stopAndHide();
    this.input.dispose();
    this.manifest = null;
    this.onComplete = null;
    this.group.removeFromParent();
  }
}
