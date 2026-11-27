import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { toPanelResourcePath } from './panel-resource-path.mjs';

export { toPanelResourcePath };

export const ASSET_URL_RE = /^(?:https?:\/\/(?![^/?#]*@)|\/Game\/|Game\/)/;

export const SLOT_META = {
  anim2d: { asset_type: 'PaperFlipbook', group: '角色' },
  character2d: { asset_type: 'PaperFlipbook', group: '角色' },
  effect2d: { asset_type: 'PaperFlipbook', group: '特效' },
  'texture-scene': { asset_type: 'Texture2D', group: '场景贴图' },
  textureScene: { asset_type: 'Texture2D', group: '场景贴图' },
  'texture-prop': { asset_type: 'Texture2D', group: '道具贴图' },
  textureProp: { asset_type: 'Texture2D', group: '道具贴图' },
  'texture-ui': { asset_type: 'Texture2D', group: '界面贴图' },
  textureUI: { asset_type: 'Texture2D', group: '界面贴图' },
  audio: { asset_type: 'SoundWave', group: '音频' },
  video: { asset_type: 'Video', group: '视频' },
  model: { asset_type: 'StaticMesh', group: '模型' },
  staticmesh: { asset_type: 'StaticMesh', group: '模型' },
  skeletalmesh: { asset_type: 'SkeletalMesh', group: '骨骼模型' },
  animation: { asset_type: 'AnimSequence', group: '动画' },
};

const SLOT_MARK_RE = /^\s*\/\/\s*@slot\s+(\S+)\s+(\S+)(?:\s+(\S+))?\s*$/;
const TYPE_META = {
  SoundWave: SLOT_META.audio,
  PaperFlipbook: SLOT_META.character2d,
  Video: SLOT_META.video,
  Texture2D: SLOT_META['texture-ui'],
  StaticMesh: SLOT_META.model,
  SkeletalMesh: SLOT_META.skeletalmesh,
  AnimSequence: SLOT_META.animation,
};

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

function isRelativeResourcePath(source) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(source)) return false;
  if (source.startsWith('./') || /(?:^|\/)\.\.(?:\/|$)/.test(source)) return false;
  return /^(?:\/?Glb\/Game\/|test1\/)/.test(source);
}

export function isExportableUrl(value) {
  const source = String(value ?? '').trim();
  if (!source || /['"\\]/.test(source)) return false;
  return ASSET_URL_RE.test(source) || isRelativeResourcePath(source);
}

export function collectSlots(srcRoot) {
  const byName = new Map();
  for (const file of walkTsFiles(srcRoot)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    for (const line of lines) {
      const match = SLOT_MARK_RE.exec(line);
      if (!match) continue;
      const category = match[1];
      const name = match[2];
      if (!SLOT_META[category]) continue;
      if (byName.has(name)) continue;
      byName.set(name, { category, name, source: match[3] });
    }
  }
  return [...byName.values()];
}

export function mergeSlotUrlsIntoAssets(assets, slots) {
  const next = (assets && typeof assets === 'object' && !Array.isArray(assets))
    ? { ...assets }
    : {};
  let changed = false;
  for (const slot of slots) {
    const current = String(next[slot.name] ?? '').trim();
    if (isExportableUrl(current)) continue;
    if (!isExportableUrl(slot.source)) continue;
    next[slot.name] = String(slot.source).trim();
    changed = true;
  }
  return { assets: next, changed };
}

export function rewriteAssetAddresses(assets) {
  const json = (assets && typeof assets === 'object' && !Array.isArray(assets))
    ? { ...assets }
    : {};
  let changed = false;
  for (const [name, value] of Object.entries(json)) {
    if (typeof value !== 'string' || !isExportableUrl(value)) continue;
    const panel = toPanelResourcePath(value);
    if (panel === value) continue;
    json[name] = panel;
    changed = true;
  }
  return { assets: json, changed };
}

function inferMeta(name, previous, value) {
  const known = TYPE_META[previous?.asset_type];
  if (known) return known;
  if (/\.(?:glb|gltf)(?:[?#]|$)/i.test(value)) return SLOT_META.model;
  if (/\.(?:mp3|ogg|wav|m4a)(?:[?#]|$)/i.test(value) || /bgm|music|audio|sfx/i.test(name)) return SLOT_META.audio;
  return SLOT_META['texture-ui'];
}

function controlEntry(name, meta, previous) {
  const title = typeof previous?.title === 'string' && previous.title.trim()
    ? previous.title.trim()
    : name;
  return {
    title,
    tab: '游戏资源',
    group: meta.group,
    type: 'resource',
    asset_type: meta.asset_type,
  };
}

export function buildAssetControls({ slots, assets, previous = {} }) {
  const out = {};
  const seen = new Set();
  const json = (assets && typeof assets === 'object' && !Array.isArray(assets)) ? assets : {};

  for (const slot of slots) {
    if (!isExportableUrl(json[slot.name])) continue;
    const meta = SLOT_META[slot.category];
    if (!meta) continue;
    seen.add(slot.name);
    out[slot.name] = controlEntry(slot.name, meta, previous[slot.name]);
  }

  for (const [name, value] of Object.entries(json)) {
    if (seen.has(name)) continue;
    if (!isExportableUrl(value)) continue;
    const meta = inferMeta(name, previous[name], value);
    out[name] = controlEntry(name, meta, previous[name]);
  }

  return out;
}

function rewriteResourceNode(node, controls, path, state) {
  if (Array.isArray(node)) {
    return node.map((item, index) => rewriteResourceNode(item, controls, `${path}.${index}`, state));
  }
  if (node && typeof node === 'object') {
    const out = {};
    for (const [key, value] of Object.entries(node)) {
      const nextPath = path ? `${path}.${key}` : key;
      out[key] = rewriteResourceNode(value, controls, nextPath, state);
    }
    return out;
  }
  if (typeof node !== 'string' || controls[path]?.type !== 'resource') return node;
  const panel = toPanelResourcePath(node);
  if (panel !== node) state.changed = true;
  return panel;
}

function rewriteOwnedResourcePaths(configDir) {
  if (!existsSync(configDir)) return;
  for (const name of readdirSync(configDir)) {
    // 场景清单按原始 /Game/ 地址与编辑器判等，不能改写，否则下一次同步会重复登记。
    if (!name.endsWith('.json') || name.endsWith('.controls.json') || ['assets.json', 'scene_assets.json'].includes(name)) continue;
    const controls = readJson(join(configDir, `${name.slice(0, -'.json'.length)}.controls.json`), null);
    if (!controls || typeof controls !== 'object' || Array.isArray(controls)) continue;
    const dataPath = join(configDir, name);
    const data = readJson(dataPath, null);
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    const state = { changed: false };
    const next = rewriteResourceNode(data, controls, '', state);
    if (!state.changed) continue;
    writeFileSync(dataPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  }
}

const RESOURCE_PATH_FIELDS = ['origin', 'default', 'value', 'change_value', 'previous_value'];

export function decodeSnapshotResourcePaths(projectRoot) {
  const snapshotPath = join(projectRoot, 'unified_data_control_config.json');
  if (!existsSync(snapshotPath)) return { updated: 0 };
  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  } catch {
    return { updated: 0 };
  }
  if (!Array.isArray(snapshot)) return { updated: 0 };
  let updated = 0;
  for (const entry of snapshot) {
    const control = entry?.control;
    if (control?.type !== 'resource') continue;
    let changed = false;
    for (const field of RESOURCE_PATH_FIELDS) {
      if (typeof control[field] !== 'string') continue;
      const panel = toPanelResourcePath(control[field]);
      if (panel === control[field]) continue;
      control[field] = panel;
      changed = true;
    }
    if (changed) updated += 1;
  }
  if (updated) writeFileSync(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  return { updated };
}

function readJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fallback;
  }
}

export function syncAssetControls(projectRoot) {
  const srcRoot = join(projectRoot, 'src');
  const configDir = join(projectRoot, 'configs');
  const assetsPath = join(configDir, 'assets.json');
  const controlsPath = join(configDir, 'assets.controls.json');
  const assets = readJson(assetsPath, {});
  const previous = readJson(controlsPath, {});
  const slots = collectSlots(srcRoot);
  const merged = mergeSlotUrlsIntoAssets(assets, slots);
  const rewritten = rewriteAssetAddresses(merged.assets);
  const nextAssets = rewritten.assets;
  if (merged.changed || rewritten.changed) {
    mkdirSync(configDir, { recursive: true });
    writeFileSync(assetsPath, `${JSON.stringify(nextAssets, null, 2)}\n`, 'utf8');
  }
  const controls = buildAssetControls({ slots, assets: nextAssets, previous });
  const count = Object.keys(controls).length;
  rewriteOwnedResourcePaths(configDir);
  if (count === 0 && !existsSync(controlsPath)) {
    return { path: controlsPath, count };
  }
  mkdirSync(configDir, { recursive: true });
  writeFileSync(controlsPath, `${JSON.stringify(controls, null, 2)}\n`, 'utf8');
  return { path: controlsPath, count };
}

export function readControlSnapshot(projectRoot) {
  const snapshotPath = join(projectRoot, 'unified_data_control_config.json');
  if (!existsSync(snapshotPath)) return [];
  try {
    const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    return Array.isArray(snapshot) ? snapshot : [];
  } catch {
    return [];
  }
}

function overlayValue(control) {
  if (!control || typeof control !== 'object') return '';
  if (Object.hasOwn(control, 'change_value')) return control.change_value;
  if (Object.hasOwn(control, 'value')) return control.value;
  return control.default;
}

export function applySnapshotAssetAddresses(projectRoot, previousSnapshot = []) {
  const snapshotPath = join(projectRoot, 'unified_data_control_config.json');
  const assetsPath = join(projectRoot, 'configs', 'assets.json');
  if (!existsSync(snapshotPath) || !existsSync(assetsPath)) return { updated: 0 };
  const assets = readJson(assetsPath, {});
  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  } catch {
    return { updated: 0 };
  }
  if (!Array.isArray(snapshot)) return { updated: 0 };

  const prevBySchema = new Map(
    (Array.isArray(previousSnapshot) ? previousSnapshot : [])
      .filter((entry) => entry && typeof entry.schema === 'string')
      .map((entry) => [entry.schema, entry]),
  );
  let updated = 0;

  for (const entry of snapshot) {
    if (!entry || typeof entry.schema !== 'string' || !entry.schema.startsWith('assets.')) continue;
    if (entry.control?.type !== 'resource') continue;
    const name = entry.schema.slice('assets.'.length);
    if (!name || name.includes('.')) continue;
    const jsonUrl = String(assets[name] ?? '').trim();
    if (!isExportableUrl(jsonUrl)) continue;
    const panel = toPanelResourcePath(jsonUrl);
    const prev = prevBySchema.get(entry.schema);
    const prevOrigin = prev?.control?.origin ?? prev?.control?.default;
    const prevPanel = prev ? toPanelResourcePath(prevOrigin) : '';
    const codeChanged = !prev || (prevPanel !== panel && prevPanel !== toPanelResourcePath(jsonUrl));
    const ctrl = entry.control;
    const already = ctrl.origin === panel
      && ctrl.default === panel
      && overlayValue(ctrl) === panel
      && !Object.hasOwn(ctrl, 'change_value');
    if (already) continue;
    const originTouched = ctrl.origin !== panel || ctrl.default !== panel;
    if (!codeChanged && !originTouched) continue;
    ctrl.origin = panel;
    ctrl.default = panel;
    if (codeChanged) {
      ctrl.value = panel;
      delete ctrl.change_value;
      delete ctrl.previous_value;
    }
    updated += 1;
  }

  if (updated) {
    writeFileSync(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  }
  return { updated };
}
