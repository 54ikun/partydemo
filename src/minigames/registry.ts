import catalog, { legacyFolders } from 'virtual:minigame-catalog';
import { compareManifests, manifestProblem, supportsPlayers } from '../domain/minigame-manifest.mjs';
import type { LegacyManifest, MinigameFactory, MinigameManifest, SimulationRules } from './sdk';

interface MinigameEntry {
  readonly manifest: MinigameManifest;
  readonly load: () => Promise<MinigameFactory>;
}

const entries = new Map<string, MinigameEntry>();
const sharedIds = new Set(catalog.map(m => m.id));
const loaded = new Map<string, MinigameFactory>();
const rules = new Map<string, SimulationRules>();
const failed = new Set<string>();

/** 运行时注册（如外部包或调试插件）。目录内插件会被自动发现，无需调用。 */
export function registerMinigame(source: LegacyManifest, load: () => Promise<MinigameFactory>): boolean {
  const manifest: MinigameManifest = {
    version: 1, enabled: true, order: 100, minPlayers: 2, maxPlayers: 8,
    inputLayout: Object.keys(source.actions ?? {}).length ? 'move_actions' : 'move', ...source,
  };
  const problem = entries.has(manifest.id) ? 'id 重复' : manifestProblem(manifest);
  if (problem) {
    console.error(`[minigames] 跳过插件 ${manifest.id}：${problem}`);
    return false;
  }
  entries.set(manifest.id, { manifest, load });
  return true;
}

const manifestModules = import.meta.glob<LegacyManifest>('./plugins/*/manifest.ts', { eager: true, import: 'default' });
const sessionModules = import.meta.glob<MinigameFactory>('./plugins/*/session.ts', { import: 'default' });
const simulationModules = import.meta.glob<SimulationRules>('./plugins/*/simulation.mjs');
const covers = import.meta.glob<string>('./plugins/*/practice.webp', { eager: true, query: '?url', import: 'default' });

for (const manifest of catalog) {
  const load = sessionModules[`./plugins/${manifest.id}/session.ts`];
  if (load) registerMinigame(manifest, load);
  else console.error(`[minigames] ${manifest.id}: 缺少 session.ts`);
}

// Legacy TypeScript manifests are client-only until they have a shared descriptor.
for (const [path, manifest] of Object.entries(manifestModules)) {
  const folder = path.split('/')[2];
  if (!legacyFolders.includes(folder)) continue;
  const load = sessionModules[`./plugins/${folder}/session.ts`];
  if (manifest?.id !== folder) console.error(`[minigames] 跳过 ${path}：manifest.id 须与目录名 ${folder} 一致`);
  else if (!load) console.error(`[minigames] 跳过 ${folder}：缺少 session.ts`);
  else registerMinigame(manifest, load);
}

export function getMinigameManifest(id: string | null | undefined): MinigameManifest | null {
  return (id && entries.get(id)?.manifest) || null;
}

/** 可进入轮换的小游戏，按 order、id 排序；给出人数时只保留支持该人数的。 */
export function listMinigames(playerCount?: number, scope: 'local' | 'shared' = 'local'): MinigameManifest[] {
  return [...entries.values()]
    .map((entry) => entry.manifest)
    .filter(m => scope === 'local' || sharedIds.has(m.id))
    .filter((m) => m.enabled && !failed.has(m.id) && supportsPlayers(m, playerCount))
    .sort(compareManifests);
}

/** 单人练习是插件单独声明的本地玩法，不参与正式人数筛选。 */
export function listPracticeGames(): MinigameManifest[] {
  return listMinigames(undefined, 'shared').filter(m => m.practice);
}

export function practiceCover(id: string): string | undefined {
  return covers[`./plugins/${id}/practice.webp`];
}

/** 进局前预载会话代码，使回合末开场无需等待网络。单个插件加载失败只将其移出轮换。 */
export async function preloadMinigames(ids: readonly string[]): Promise<void> {
  await Promise.all(ids.map(async (id) => {
    const entry = entries.get(id);
    if (!entry?.manifest.enabled || loaded.has(id)) return;
    try {
      const loadRules = simulationModules[`./plugins/${id}/simulation.mjs`];
      const [factory, simulation] = await Promise.all([entry.load(), sharedIds.has(id) ? loadRules?.() : undefined]);
      if (typeof factory !== 'function') throw new Error('session.ts 缺少默认工厂函数');
      if (sharedIds.has(id) && (typeof simulation?.createMinigame !== 'function' || typeof simulation.stepMinigame !== 'function')) {
        throw new Error('simulation.mjs 缺少有效的模拟入口');
      }
      if (simulation) rules.set(id, simulation);
      loaded.set(id, factory);
      failed.delete(id);
    } catch (error) {
      console.error(`[minigames] 插件 ${id} 加载失败，已移出轮换，可按 id 重试`, error);
      failed.add(id);
    }
  }));
}

export function getLoadedMinigame(id: string): MinigameFactory | null {
  return loaded.get(id) ?? null;
}

export function getLoadedSimulation(id: string): SimulationRules | undefined {
  return rules.get(id);
}
