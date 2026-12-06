import type { MinigameFactory, MinigameManifest } from './sdk';

interface MinigameEntry {
  readonly manifest: MinigameManifest;
  readonly load: () => Promise<MinigameFactory>;
}

const ID_PATTERN = /^[a-z][a-z0-9_]{1,47}$/;
const entries = new Map<string, MinigameEntry>();
const loaded = new Map<string, MinigameFactory>();
const failed = new Set<string>();

/** 运行时注册（如外部包或调试插件）。目录内插件会被自动发现，无需调用。 */
export function registerMinigame(manifest: MinigameManifest, load: () => Promise<MinigameFactory>): boolean {
  const problem = !ID_PATTERN.test(manifest.id) ? 'id 格式无效'
    : entries.has(manifest.id) ? 'id 重复'
      : !(manifest.durationSec > 0) ? 'durationSec 必须为正数'
        : '';
  if (problem) {
    console.error(`[minigames] 跳过插件 ${manifest.id}：${problem}`);
    return false;
  }
  entries.set(manifest.id, { manifest, load });
  return true;
}

const manifestModules = import.meta.glob<MinigameManifest>('./plugins/*/manifest.ts', { eager: true, import: 'default' });
const sessionModules = import.meta.glob<MinigameFactory>('./plugins/*/session.ts', { import: 'default' });

for (const [path, manifest] of Object.entries(manifestModules)) {
  const folder = path.split('/')[2];
  const load = sessionModules[`./plugins/${folder}/session.ts`];
  if (manifest?.id !== folder) console.error(`[minigames] 跳过 ${path}：manifest.id 须与目录名 ${folder} 一致`);
  else if (!load) console.error(`[minigames] 跳过 ${folder}：缺少 session.ts`);
  else registerMinigame(manifest, load);
}

export function getMinigameManifest(id: string | null | undefined): MinigameManifest | null {
  return (id && entries.get(id)?.manifest) || null;
}

/** 可进入轮换的小游戏，按 order、id 排序；给出人数时只保留支持该人数的。 */
export function listMinigames(playerCount?: number): MinigameManifest[] {
  const fits = (m: MinigameManifest) =>
    playerCount === undefined || (playerCount >= (m.minPlayers ?? 1) && playerCount <= (m.maxPlayers ?? Infinity));
  return [...entries.values()]
    .map((entry) => entry.manifest)
    .filter((m) => m.enabled !== false && !failed.has(m.id) && fits(m))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id));
}

/** 进局前预载会话代码，使回合末开场无需等待网络。单个插件加载失败只将其移出轮换。 */
export async function preloadMinigames(ids: readonly string[]): Promise<void> {
  await Promise.all(ids.map(async (id) => {
    const entry = entries.get(id);
    if (!entry || loaded.has(id)) return;
    try {
      loaded.set(id, await entry.load());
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
