import * as THREE from 'three';
import { withLoadDeadline } from '../domain/asset-load.mjs';
import { createFixedClock, LOCAL_MAX_STEPS, MINIGAME_STEP, seededRandom, type MinigameSimulation, type SimulationStanding } from '../domain/minigame-simulation.mjs';
import { rankMinigame } from '../domain/minigame-ranking.mjs';
import { createLobbyCharacter, type CharacterRig } from '../game/lobbyCharacter';
import { getRealisticTextureBank } from '../game/pbrTextures';
import { sound } from '../game/sound';
import type { MinigameId, MinigameStanding, PlayerState } from '../game/types';
import { LocalMinigameInput, type MinigameTouchControl } from './input';
import { getLoadedMinigame, getLoadedSimulation, getMinigameManifest } from './registry';
import { frameReader, simulationDriver } from './kit/simulation';
import type {
  MinigameContext, MinigameIntent, MinigameManifest, MinigamePlayer, MinigamePresentation, MinigameSession, WireIntent,
} from './sdk';

const DEFAULT_CAMERA = { height: 12.8, depth: 12.2, lookY: 0.4 };

export interface MinigameStartOptions {
  practice?: boolean;
  durationSec?: number;
  seed?: number;
  authority?: () => MinigameSimulation;
  networkPhase?: () => import('../domain/network-minigame.mjs').NetworkMinigame['phase'];
  sendInput?: (intent: WireIntent) => void;
  onError?: (error: unknown) => void;
}

function release(cleanup: () => void): void {
  try { cleanup(); } catch (error) { console.error('[minigames] 资源释放出错', error); }
}

/** 网格可以复用几何体/材质。共享纹理和角色由各自的资源库管理。 */
function disposeTree(root: THREE.Object3D): void {
  const owned = new Set<THREE.BufferGeometry | THREE.Material>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) return;
    owned.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) owned.add(material);
  });
  for (const resource of owned) release(() => resource.dispose());
}

type Phase = 'idle' | 'loading' | 'intro' | 'playing' | 'ending' | 'result' | 'disposed';

/** 小游戏宿主：编排插件会话的生命周期、输入、计时、名次与资源归属。 */
export class MinigameHost {
  public readonly group = new THREE.Group();
  public readonly origin = new THREE.Vector3(0, 0, -64);

  private arena = new THREE.Group();
  private readonly actors = new THREE.Group();
  private readonly input = new LocalMinigameInput();
  private readonly rigs = new Map<number, CharacterRig>();
  private readonly playerStates = new Map<number, PlayerState>();
  private readonly eliminatedAt = new Map<number, number>();
  private readonly scores = new Map<number, number>();
  private readonly intents = new Map<number, MinigameIntent>();
  private manifest: MinigameManifest | null = null;
  private session: MinigameSession | MinigamePresentation | null = null;
  private players: MinigamePlayer[] = [];
  private phase: Phase = 'idle';
  private scope: AbortController | null = null;
  private readonly cleanups = new Set<() => void>();
  private driver: ReturnType<typeof simulationDriver> | null = null;
  private readFrame = frameReader();
  private legacyClock: ReturnType<typeof createFixedClock> | null = null;
  private finishRequested = false;
  private simulationStandings: SimulationStanding[] | null = null;
  private elapsed = 0;
  private duration = 16;
  private clock?: MinigameSimulation['clock'];
  private options: MinigameStartOptions = {};
  private inputBudget = 0;
  private onComplete: ((standings: MinigameStanding[]) => void) | null = null;

  public readonly releaseKeys = () => this.input.release();

  constructor(scene: THREE.Scene) {
    this.group.position.copy(this.origin);
    this.group.visible = false;
    this.group.add(this.actors);
    scene.add(this.group);
  }

  public getActiveId(): MinigameId | null {
    return this.manifest?.id ?? null;
  }

  public getTimeLeft(): number {
    const end = this.clock ? this.clock.end * MINIGAME_STEP : this.duration;
    return Math.max(0, Math.ceil((end - this.elapsed) * 10 - 1e-8) / 10);
  }

  public get durationSec(): number {
    return this.clock ? (this.clock.end - this.clock.start) * MINIGAME_STEP : this.duration;
  }
  public get prepared(): boolean { return this.phase === 'intro'; }
  public get thirdPerson() { return this.session?.thirdPerson; }
  public get choicePanel() { return this.session && 'choicePanel' in this.session ? this.session.choicePanel : undefined; }

  public getPlayerScores() {
    return this.players.map(({ id }) => ({ id, score: this.scores.get(id) ?? 0, alive: !this.eliminatedAt.has(id) }));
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
    try {
      const position = local ? this.session?.getPlayerPosition?.(local.id) : null;
      return position ? [position[0], position[1], position[2]] : null;
    } catch (error) {
      this.fail(error);
      return null;
    }
  }

  public getCameraPose(aspect: number): { pos: THREE.Vector3; lookAt: THREE.Vector3; zoom?: number; orthographicHeight?: number } {
    try {
      const custom = this.thirdPerson?.getPose(aspect)
        ?? this.session?.getCameraPose?.(aspect, this.phase === 'loading' || this.phase === 'intro');
      if (custom) return { pos: custom.position.clone().add(this.origin), lookAt: custom.lookAt.clone().add(this.origin),
        zoom: custom.zoom, orthographicHeight: custom.orthographicHeight };
    } catch (error) {
      this.fail(error);
    }
    const cam = this.manifest?.camera ?? DEFAULT_CAMERA;
    const lookAt = this.origin.clone().add(new THREE.Vector3(0, cam.lookY, 0));
    const fit = Math.max(1, 0.98 / aspect);
    const pos = lookAt.clone().add(new THREE.Vector3(0, cam.height, cam.depth).multiplyScalar(fit));
    return { pos, lookAt };
  }

  public setTouchControl(control: MinigameTouchControl, held: boolean, cancelled = false): void {
    this.input.setTouchControl(control, held, cancelled);
  }

  public setTouchMove(x: number, z: number): void {
    this.input.setTouchMove(x, z);
  }

  public setAim(x: number, z: number): void {
    this.input.setAim(x, z);
  }

  public start(
    id: MinigameId,
    players: PlayerState[],
    onComplete: (standings: MinigameStanding[]) => void,
    options: MinigameStartOptions = {},
  ): void {
    if (this.phase === 'disposed') throw new Error('小游戏宿主已释放');
    this.stopAndHide();
    const manifest = getMinigameManifest(id);
    const factory = getLoadedMinigame(id);
    if (!manifest || !factory) throw new Error(`小游戏未注册或尚未预载：${id}`);
    if (options.practice && (options.authority || players.length !== 1 || !players[0].isHuman || !getLoadedSimulation(id))) {
      throw new Error('小游戏不支持当前练习配置');
    }
    this.phase = 'loading';
    this.scope = new AbortController();
    this.options = options;
    this.manifest = manifest;
    this.duration = manifest.timer === 'elimination' ? manifest.durationSec : options.durationSec ?? manifest.durationSec;
    this.elapsed = 0;
    this.onComplete = options.authority ? null : onComplete;
    this.group.visible = true;
    this.arena = new THREE.Group();
    this.group.add(this.arena);
    this.players = players.map((p, slot) => ({ id: p.id, name: p.name, control: p.isHuman ? 'local' : options.authority ? 'remote' : 'ai', color: p.colorNum, slot }));
    for (const p of players) this.playerStates.set(p.id, p);
    const seed = options.seed ?? (Math.random() * 2 ** 32) >>> 0;
    try {
      this.session = factory(this.createContext(seed, this.scope.signal));
      void this.session.ready?.catch(() => {});
      if ('present' in this.session && typeof this.session.present === 'function') {
        this.driver = simulationDriver({
          players: this.players, durationSec: this.duration, seed, authority: options.authority, practice: options.practice,
          finish: standings => this.requestFinish(standings),
        }, id, getLoadedSimulation(id));
        if (manifest.timer === 'elimination') this.clock = this.driver(0, this.intents).clock;
      } else if (!options.practice && 'update' in this.session && typeof this.session.update === 'function') {
        this.legacyClock = createFixedClock(LOCAL_MAX_STEPS);
      } else {
        throw new Error('小游戏缺少表现或旧会话入口');
      }
    } catch (error) {
      this.stopAndHide();
      throw error;
    }
  }

  public async ready(): Promise<void> {
    const scope = this.scope;
    if (!scope || !this.session) throw new Error('小游戏会话未启动');
    if (this.phase !== 'loading') return;
    try {
      await withLoadDeadline(Promise.all([this.session.ready, ...Array.from(this.rigs.values(), rig => rig.ready)]), scope);
      scope.signal.throwIfAborted();
      if (this.phase === 'loading') this.phase = 'intro';
    } catch (error) {
      if (scope === this.scope) this.stopAndHide();
      throw error;
    }
  }

  public beginPlay(): boolean {
    if (this.phase !== 'intro' || !this.manifest) return false;
    this.phase = 'playing';
    this.input.setActive(true, this.manifest);
    return true;
  }

  private createContext(seed: number, signal: AbortSignal): MinigameContext {
    const live = () => !signal.aborted && this.phase !== 'result';
    const writable = () => live() && !this.options.authority && !!this.legacyClock && this.phase === 'playing' && !this.finishRequested;
    return {
      root: this.arena,
      players: this.players,
      textures: getRealisticTextureBank(),
      durationSec: this.duration,
      networked: !!this.options.authority,
      authority: this.options.authority,
      signal,
      onDispose: cleanup => { if (signal.aborted) release(cleanup); else this.cleanups.add(cleanup); },
      elapsed: () => signal.aborted ? 0 : this.elapsed,
      random: seededRandom(seed ^ 0x9e3779b9),
      sfx: effect => {
        if (!live()) return;
        if (typeof effect === 'string') sound[effect]();
        else sound.playClip(effect, signal);
      },
      spawnCharacter: id => {
        const player = this.playerStates.get(id);
        if (!live() || !player) throw new Error(`无效的角色请求：${id}`);
        const previous = this.rigs.get(id);
        previous?.root.removeFromParent();
        previous?.dispose();
        const rig = createLobbyCharacter(player.colorNum, player.partyLook);
        // 即使工厂随后抛错，也不会留下无人接收的 Promise 拒绝；ready 仍等待原 Promise。
        void rig.ready.catch(() => {});
        this.rigs.set(id, rig);
        rig.setHighlight(player.isHuman);
        this.actors.add(rig.root);
        return rig;
      },
      disposeObject: object => {
        if (signal.aborted) return;
        object.removeFromParent();
        disposeTree(object);
      },
      eliminate: id => {
        if (writable() && this.playerStates.has(id) && !this.eliminatedAt.has(id)) this.eliminatedAt.set(id, this.elapsed);
      },
      isEliminated: id => !signal.aborted && this.eliminatedAt.has(id),
      setScore: (id, score) => {
        if (writable() && this.playerStates.has(id) && Number.isFinite(score)) this.scores.set(id, score);
      },
      finish: standings => { if (writable()) this.requestFinish(standings); },
    };
  }

  private requestFinish(standings?: SimulationStanding[]): void {
    if (this.phase !== 'playing' || this.options.authority || this.finishRequested) return;
    this.finishRequested = true;
    this.simulationStandings = standings ?? null;
  }

  public update(dt: number, totalTime: number): void {
    if (!this.session || !this.manifest || this.phase === 'loading') return;
    const scope = this.scope;
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(dt, LOCAL_MAX_STEPS * MINIGAME_STEP)) : 0;
    try {
      this.intents.clear();
      if (this.options.authority) {
        const phase = this.options.networkPhase?.() ?? 'playing';
        if (phase === 'playing') {
          if (this.phase === 'intro') this.beginPlay();
          this.inputBudget += step;
          if (this.inputBudget >= 0.1) {
            this.inputBudget %= 0.1;
            const intent = this.input.readNetwork(this.thirdPerson?.movementYaw);
            if (this.choicePanel) Object.assign(intent, this.choicePanel.direction);
            this.options.sendInput?.(intent);
          }
        } else if (phase === 'result' && this.phase !== 'result') {
          this.phase = 'result';
          this.input.setActive(false);
        }
      }

      if (this.phase === 'intro' && 'present' in this.session && this.driver) {
        if (this.session.preview) this.session.preview(step, totalTime);
        else this.session.present(step, totalTime, this.readFrame(this.driver(0, this.intents)));
        return;
      }
      if (!this.options.authority && (this.phase !== 'playing' || step === 0)) return;

      if ('present' in this.session && this.driver) {
        const state = this.driver(step, this.sampleInput);
        this.elapsed = state.elapsed;
        if (this.manifest.timer === 'elimination') this.clock = state.clock;
        this.eliminatedAt.clear();
        for (const p of state.players) {
          if (!p.alive) this.eliminatedAt.set(p.id, p.eliminatedAt);
          if (p.score !== undefined) this.scores.set(p.id, p.score);
        }
        // Deliver the final frame before committing results. A failed presentation cancels the match.
        if (this.finishRequested) this.phase = 'ending';
        this.session.present(step, totalTime, this.readFrame(state));
      } else if ('update' in this.session && this.legacyClock) {
        const session = this.session;
        if (this.options.authority) {
          this.elapsed = this.options.authority().elapsed;
          session.update(step, totalTime, this.intents);
          return;
        }
        this.legacyClock(step, () => {
          if (!this.finishRequested) {
            this.elapsed += MINIGAME_STEP;
            session.update(MINIGAME_STEP, totalTime, this.sampleInput());
            if (this.elapsed + 1e-9 >= this.duration || (this.manifest?.scoring === 'survival' && this.getAliveCount() <= 1)) this.requestFinish();
          }
          return this.scope === scope && !this.finishRequested;
        });
      }
    } catch (error) {
      if (this.scope === scope) this.fail(error);
      return;
    }
    if (this.scope === scope && this.finishRequested) this.finish();
  }

  private fail(error: unknown): void {
    const onError = this.phase === 'result' ? undefined : this.options.onError;
    this.stopAndHide();
    if (onError) onError(error);
    else console.error('[minigames] 运行失败，场景已释放', error);
  }

  private readonly sampleInput = () => {
    const local = this.input.read(this.thirdPerson?.movementYaw);
    if (this.choicePanel) Object.assign(local, this.choicePanel.direction);
    for (const p of this.players) if (p.control === 'local') this.intents.set(p.id, local);
    return this.intents;
  };

  private finish(): void {
    if (!this.onComplete || !this.manifest || this.options.authority) return;
    const complete = this.onComplete;
    this.onComplete = null;
    this.phase = 'result';
    this.input.setActive(false);
    const ranks = this.simulationStandings ?? rankMinigame(
      this.players.map(p => ({ playerId: p.id, eliminatedAt: this.eliminatedAt.get(p.id) ?? -1, score: this.scores.get(p.id) })),
      this.manifest.scoring,
      this.elapsed,
    );
    complete(ranks.map(r => ({ ...r, keysAwarded: 0, itemAwarded: null })));
  }

  public stopAndHide(): void {
    if (!this.scope) return;
    const scope = this.scope;
    this.scope = null;
    this.phase = 'idle';
    this.group.visible = false;
    this.onComplete = null;
    this.options = {};
    this.input.setActive(false);
    this.inputBudget = 0;
    this.finishRequested = false;
    this.simulationStandings = null;
    this.driver = null;
    this.clock = undefined;
    this.legacyClock = null;
    this.readFrame = frameReader();
    this.manifest = null;
    scope.abort();
    for (const cleanup of this.cleanups) release(cleanup);
    this.cleanups.clear();
    release(() => this.session?.dispose?.());
    this.session = null;
    for (const rig of this.rigs.values()) release(() => rig.dispose());
    this.rigs.clear();
    disposeTree(this.arena);
    this.arena.clear();
    this.arena.removeFromParent();
    this.actors.clear();
    this.intents.clear();
    this.playerStates.clear();
    this.eliminatedAt.clear();
    this.scores.clear();
    this.players = [];
  }

  public dispose(): void {
    this.stopAndHide();
    this.phase = 'disposed';
    this.input.dispose();
    this.group.removeFromParent();
  }
}
