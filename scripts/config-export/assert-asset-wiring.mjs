import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isExportableUrl } from './sync-asset-controls.mjs';
import { manifestEntryUrl, sceneAssetControlPath } from './sync-scene-assets.mjs';

const QUOTED_URL = /(['"`])((?:https?:\/\/file\.craft\.qq\.com\/|\/Game\/|Game\/)[^'"`\\]*)\1/g;

function walkTsFiles(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(path, acc);
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) acc.push(path);
  }
  return acc;
}

function readJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fallback;
  }
}

// 场景编辑器持有的场景数据 `src/scenes/**/scene.ts` 以云资产虚拟路径 `/Game/...` 引用 glb：
// 该路径是编辑器的数据契约（`editor/src/core/sceneSource.ts` 只接受纯字面量），
// 不能改成 `configs/assets.json` 的导入引用。它走的是另一条链——清单环：
// `/Game/` 引用登记进 `configs/scene_assets.json`（编辑器退出保存与 export-config 两处同键生成）。
// 契约见 knowledge/SceneEditorCompat.md 与 skills/scene-editor-compat/SKILL.md 第 8 步。
function isSceneEditorSceneData(projectRoot, file) {
  const rel = relative(projectRoot, file).replaceAll('\\', '/');
  return rel.startsWith('src/scenes/') && rel.endsWith('/scene.ts');
}

export function findHardcodedAssetUrls(projectRoot) {
  const srcRoot = join(projectRoot, 'src');
  const found = [];
  for (const file of walkTsFiles(srcRoot)) {
    if (isSceneEditorSceneData(projectRoot, file)) continue;
    const text = readFileSync(file, 'utf8');
    if (text.includes('configs/assets.json')) continue;
    for (const match of text.matchAll(QUOTED_URL)) {
      const url = match[2].trim();
      if (!isExportableUrl(url)) continue;
      found.push({ file: relative(projectRoot, file), url });
    }
  }
  return found;
}

export function findMissingAssetSchemas(projectRoot) {
  const assets = readJson(join(projectRoot, 'configs', 'assets.json'), {});
  const snapshot = readJson(join(projectRoot, 'unified_data_control_config.json'), []);
  if (!assets || typeof assets !== 'object' || Array.isArray(assets)) return [];
  const schemas = new Set(
    (Array.isArray(snapshot) ? snapshot : [])
      .map((entry) => entry?.schema)
      .filter((schema) => typeof schema === 'string'),
  );
  const missing = [];
  for (const [name, value] of Object.entries(assets)) {
    if (!isExportableUrl(value)) continue;
    if (!schemas.has(`assets.${name}`)) missing.push(name);
  }
  return missing;
}

export function assertAssetsWired(projectRoot) {
  const literals = findHardcodedAssetUrls(projectRoot);
  if (literals.length) {
    const lines = literals.map((item) => `${item.file}: ${item.url}`).join('\n');
    throw new Error(`资源地址写在源码里，未从 configs/assets.json 导入：\n${lines}`);
  }
  const missing = findMissingAssetSchemas(projectRoot);
  if (missing.length) {
    throw new Error(`configs/assets.json 的这些键没有进入 unified_data_control_config.json：${missing.join(', ')}`);
  }
  const manifest = readJson(join(projectRoot, 'configs', 'scene_assets.json'), {});
  const snapshot = readJson(join(projectRoot, 'unified_data_control_config.json'), []);
  const resources = new Set(
    (Array.isArray(snapshot) ? snapshot : [])
      .filter((entry) => entry?.control?.type === 'resource')
      .map((entry) => entry.schema),
  );
  const missingSceneAssets = Object.entries(manifest).filter(([key, entry]) =>
    manifestEntryUrl(entry) && !resources.has(`scene_assets.${sceneAssetControlPath(key, entry)}`),
  ).map(([key]) => key);
  if (missingSceneAssets.length) {
    throw new Error(`configs/scene_assets.json 的这些资源没有进入 unified_data_control_config.json：${missingSceneAssets.join(', ')}`);
  }
}
