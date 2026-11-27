import { readFile, readdir, writeFile, rename, unlink } from 'node:fs/promises';
import { resolve, relative, isAbsolute, join, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createConfigEntries, resolveConfig } from './config.mjs';

export function projectPath(root, path) {
  const target = resolve(root, path);
  const rel = relative(resolve(root), target);
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel)) throw new Error(`Path escapes project: ${path}`);
  return target;
}

async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw new Error(`${path}: ${error.message}`, { cause: error });
  }
}

export async function readProjectConfigs(projectRoot) {
  const root = resolve(projectRoot);
  const manifest = { configs: 'configs', ...await readJson(join(root, 'game-runtime.json'), {}), projectRoot: root };
  const configRoot = projectPath(root, manifest.configs);
  let files;
  try { files = await readdir(configRoot, { withFileTypes: true }); }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Configured directory is missing: ${configRoot}. Existing panel values were not changed.`);
    throw error;
  }
  const configs = [];
  for (const file of files.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!file.isFile() || !file.name.endsWith('.json') || file.name.endsWith('.controls.json')) continue;
    const name = basename(file.name, '.json');
    const path = join(configRoot, file.name);
    const metadataPath = join(configRoot, `${name}.controls.json`);
    configs.push({ name, path, metadataPath, data: await readJson(path), metadata: await readJson(metadataPath, {}) });
  }
  const snapshotPath = join(root, 'unified_data_control_config.json');
  const snapshot = await readJson(snapshotPath, []);
  if (!Array.isArray(snapshot) && !(snapshot && typeof snapshot === 'object' && Object.keys(snapshot).length === 0)) {
    throw new Error(`${snapshotPath}: expected a ConfigItem array`);
  }
  return { manifest, configs, snapshotPath, snapshot: Array.isArray(snapshot) ? snapshot : [] };
}

const exportQueues = new Map();
export function exportProjectConfig(projectRoot, options = {}) {
  const key = resolve(projectRoot);
  const previous = exportQueues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => writeProjectConfig(key, options));
  exportQueues.set(key, next);
  return next.finally(() => { if (exportQueues.get(key) === next) exportQueues.delete(key); });
}

async function writeProjectConfig(projectRoot, options) {
  const state = await readProjectConfigs(projectRoot);
  const warnings = [];
  const entries = state.configs.flatMap(config => createConfigEntries(config.name, config.data, config.metadata, state.snapshot, { onWarn: warning => warnings.push(warning) }));
  const output = `${JSON.stringify(entries, null, 2)}\n`;
  let current = '';
  try { current = await readFile(state.snapshotPath, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (current !== output) {
    if (options.check) throw new Error('Configuration snapshot is stale. Run the export-config command before collecting the upload snapshot.');
    const temporary = `${state.snapshotPath}.${process.pid}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, output, 'utf8'); await rename(temporary, state.snapshotPath); }
    finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  }
  for (const warning of warnings) options.onWarn?.(warning);
  return { entries, warnings, changed: current !== output };
}

export async function resolvedProjectConfigs(projectRoot) {
  const state = await readProjectConfigs(projectRoot);
  return { ...state, resolved: new Map(state.configs.map(config => [resolve(config.path), resolveConfig(config.name, config.data, config.metadata, state.snapshot, { cdnBase: state.manifest.cdnBase })])) };
}
