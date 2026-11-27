// Register scene GLB references in the platform resource manifest.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 识别 scene.ts 的 GLB source 形态：`source: { kind: 'glb', url: '/Game/...' }` */
const SCENE_GLB_URL_RE = /kind:\s*['"]glb['"]\s*,\s*url:\s*['"]([^'"]+)['"]/g;

/** JSON key 白名单：runtime 的 assertKey 会因含点号直接中断 vite build */
const UNSAFE_KEY_RE = /[^0-9A-Za-z\u4e00-\u9fa5]/g;
const RESERVED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

// Deterministic keys; compare resources by URL because key normalization is lossy.
export function sanitizeAssetKey(url) {
  let key = String(url || '')
    .replace(/^\/Game\//, '')
    .replace(UNSAFE_KEY_RE, '_')
    .replace(/^_+|_+$/g, '');
  if (!key) key = 'asset';
  // JSON key 不以数字开头：补前缀，避免歧义与下游 schema 解析问题
  if (/^\d/.test(key)) key = 'a_' + key;
  return key;
}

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

/** 扫 src 下全部 .ts，收集 `/Game/...` 的 glb 引用（去重，保持出现顺序） */
export function collectSceneAssetUrls(projectRoot) {
  const urls = new Set();
  for (const file of walkTsFiles(join(projectRoot, 'src'))) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes('glb')) continue;
    for (const match of text.matchAll(SCENE_GLB_URL_RE)) {
      const url = match[1].trim();
      if (url.startsWith('/Game/')) urls.add(url);
    }
  }
  return [...urls];
}

function readManifest(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    // 缺文件或坏文件都按空清单重建（清单是可再生产物，不必保留坏内容）
    return {};
  }
}

/** 取清单条目的资源地址：既认 `{ value }` 包装形态，也认裸字符串形态 */
export function manifestEntryUrl(entry) {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object' && typeof entry.value === 'string') return entry.value;
  return '';
}

export function sceneAssetControlPath(key, entry) {
  return typeof entry === 'string' ? key : `${key}.value`;
}

function syncSceneAssetControls(manifestPath, manifest) {
  const controlsPath = join(dirname(manifestPath), 'scene_assets.controls.json');
  const previous = existsSync(controlsPath) ? readFileSync(controlsPath, 'utf8') : '';
  const oldControls = readManifest(controlsPath);
  const controls = {};
  for (const [key, entry] of Object.entries(manifest)) {
    const url = manifestEntryUrl(entry);
    if (!url) continue;
    const path = sceneAssetControlPath(key, entry);
    const old = oldControls[path];
    const metadata = old && typeof old === 'object' && !Array.isArray(old) ? old : {};
    const assetType = metadata.asset_type ?? entry?.asset_type ?? 'StaticMesh';
    controls[path] = {
      title: url.split('/').at(-1).replace(/\.(?:glb|gltf)$/i, ''),
      tab: '游戏资源',
      group: '场景模型',
      ...metadata,
      type: 'resource',
      asset_type: assetType === 'StaticModel' ? 'StaticMesh' : assetType,
    };
  }
  const next = `${JSON.stringify(controls, null, 2)}\n`;
  if (next === previous) return false;
  mkdirSync(dirname(controlsPath), { recursive: true });
  writeFileSync(controlsPath, next, 'utf8');
  return true;
}

/** 地址的短摘要，只用于键碰撞时派生后缀：同一地址在任意一端都得到同一个后缀，不依赖写入顺序 */
function assetUrlDigest(url) {
  let hash = 0;
  for (let i = 0; i < url.length; i += 1) hash = (hash * 31 + url.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36).padStart(7, '0').slice(-7);
}

/**
 * 键被**另一个地址**占用时，派生确定性的唯一键。
 *
 * 派生是有损的（`-` / 空格 / 点 / `_` 全折成 `_`），两个不同地址可能撞同一个键。
 * 此时直接跳过会让那条资产永远进不了包（静默故障），覆盖则丢掉先登记的那条，
 * 所以追加地址摘要作后缀——三处（编辑器 / 构建期 / 宿主）同规则，碰撞时也得到同一个键。
 */
export function collisionSafeKey(baseKey, url, manifest) {
  const digest = assetUrlDigest(url);
  let key = `${baseKey}_${digest}`;
  let n = 2;
  while (manifest[key] !== undefined && manifestEntryUrl(manifest[key]) !== url) {
    key = `${baseKey}_${digest}_${n}`;
    n += 1;
  }
  return key;
}

/**
 * 幂等合并：把源码里的 `/Game/` 场景资产登记进 `configs/scene_assets.json`。
 *
 * - 保留既有条目（含其它来源登记的键），只追加缺失的，**从不删除**——与编辑器 / 宿主同语义，
 *   避免把「另一端刚登记、这一端还没看到」的条目剪掉。
 * - **判等一律比 `value`（资源地址），不比键**：键是派生标识、派生有损，两个地址可能撞同一个键。
 *   按键判会在碰撞时静默漏登记——那条资产永远进不了包，正是本环要防的静默故障本身。
 * - 键被别的地址占用时派生带地址摘要的唯一键（`collisionSafeKey`）：不跳过、不覆盖。
 * - 迁移历史遗留的含点键（会让 vite build 永久失败），按原值重新派生安全键。
 * - 工程里没有任何 `/Game/` 场景资产且清单不存在时不建文件，避免污染无关工程。
 * - 为清单中的全部资源补齐 controls（包括编辑器已登记的条目），确保通用导出器能收录。
 *
 * @returns {{added:number, migrated:number, changed:boolean, path:string|null, total:number}}
 */
export function syncSceneAssets(projectRoot) {
  const urls = collectSceneAssetUrls(projectRoot);
  const manifestPath = join(projectRoot, 'configs', 'scene_assets.json');
  const exists = existsSync(manifestPath);
  if (!urls.length && !exists) return { added: 0, migrated: 0, changed: false, path: null, total: 0 };

  const manifest = readManifest(manifestPath);
  const previous = `${JSON.stringify(manifest, null, 2)}\n`;

  let migrated = 0;
  for (const oldKey of Object.keys(manifest)) {
    if (!oldKey.includes('.') && !RESERVED_KEYS.has(oldKey)) continue;
    const entry = manifest[oldKey];
    const url = manifestEntryUrl(entry) || oldKey;
    const newKey = sanitizeAssetKey(url);
    delete manifest[oldKey];
    const occupant = manifest[newKey];
    if (occupant === undefined) manifest[newKey] = entry;
    else if (manifestEntryUrl(occupant) !== manifestEntryUrl(entry)) {
      // 新键被另一个地址占用：派生唯一键，别把这条丢掉
      manifest[collisionSafeKey(newKey, url, manifest)] = entry;
    }
    // 占用者地址相同 = 旧键是既有条目的重复，删掉旧键即可
    migrated++;
  }

  const registered = new Set(Object.values(manifest).map(manifestEntryUrl).filter(Boolean));
  let added = 0;
  for (const url of urls) {
    if (registered.has(url)) continue;
    const baseKey = sanitizeAssetKey(url);
    const key = manifest[baseKey] === undefined ? baseKey : collisionSafeKey(baseKey, url, manifest);
    manifest[key] = { type: 'resource', asset_type: 'StaticModel', value: url };
    registered.add(url);
    added++;
  }

  const next = `${JSON.stringify(manifest, null, 2)}\n`;
  if (next !== previous) {
    mkdirSync(dirname(manifestPath), { recursive: true });
    writeFileSync(manifestPath, next, 'utf8');
  }
  const controlsChanged = syncSceneAssetControls(manifestPath, manifest);
  return {
    added,
    migrated,
    changed: next !== previous || controlsChanged,
    path: 'configs/scene_assets.json',
    total: Object.keys(manifest).length,
  };
}
