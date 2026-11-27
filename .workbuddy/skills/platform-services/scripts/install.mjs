import { readFile, lstat, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const pair = name => [`${name}.mjs`, `${name}.d.mts`];
const within = (dir, names) => names.map(name => `${dir}/${name}`);
const identity = [...pair('platform-service'), ...within('identity', ['shared.mjs', 'qq-session.mjs', 'qq-ai-game-sdk.min.js'])];
const release = {
  version: '1.3.0',
  target: 'src/skill-modules/platform-services',
  defaults: ['identity'],
  groups: {
    identity,
    leaderboard: [...identity, ...pair('leaderboard')],
    save: [...identity, ...pair('save')],
  },
};
const skillAssets = resolve(dirname(fileURLToPath(import.meta.url)), '../assets');
const assets = join(skillAssets, 'modules');
const BACKUP_SUFFIX = '.previous';
const safeParts = value => typeof value === 'string' && value.split('/').every(part => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(part));

async function checkedPath(root, name) {
  if (!safeParts(name)) throw new Error(`Invalid package path: ${name}`);
  const target = resolve(root, name);
  const rel = relative(root, target);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('../')) throw new Error(`Path escapes project: ${name}`);
  let current = root;
  for (const part of name.split('/')) {
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new Error(`Symbolic links are not allowed: ${current}`);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return target;
}

async function readOptional(path) {
  try {
    return await readFile(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function readRecord(path) {
  try {
    const record = JSON.parse(await readFile(path, 'utf8'));
    return record && typeof record === 'object' ? record : {};
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

// The DS scaffold belongs to the game once installed. Never overwrite it.
async function installDsScaffold(root) {
  const target = await checkedPath(root, 'ds');
  try {
    const info = await lstat(target);
    if (!info.isDirectory()) throw new Error('ds must be a directory');
    return { target: 'ds', status: 'kept' };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const names = ['main.mjs', 'AGENTS.md'];
  const scaffold = join(skillAssets, 'scaffold', 'ds');
  const entries = await Promise.all(names.map(async name => ({
    name,
    bytes: await readFile(await checkedPath(scaffold, name)),
  })));
  try {
    await mkdir(target);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const info = await lstat(target);
    if (!info.isDirectory() || info.isSymbolicLink()) throw error;
    return { target: 'ds', status: 'kept' };
  }
  for (const { name, bytes } of entries) {
    await writeFile(join(target, name), bytes, { flag: 'wx' });
  }
  return { target: 'ds', status: 'created' };
}

export async function installPackage(project, modules, source = assets) {
  const root = resolve(project);
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Project root must be a real directory');
  await readFile(await checkedPath(root, 'package.json'));
  const selected = modules ?? release.defaults;
  if (!Array.isArray(selected) || !selected.length) throw new Error('Select at least one module');
  const serviceModules = selected.filter(module => module !== 'multiplayer');
  for (const module of serviceModules) {
    if (!Object.hasOwn(release.groups, module)) throw new Error(`Unknown module: ${module}`);
  }
  const installDs = selected.includes('multiplayer');
  if (serviceModules.length === 0) {
    const scaffolds = [await installDsScaffold(root)];
    return { root: release.target, version: release.version, previousVersion: '', modules: [], backups: [], scaffolds };
  }

  const recordPath = await checkedPath(root, `${release.target}/installed.json`);
  const previous = await readRecord(recordPath);
  const kept = Array.isArray(previous.modules) ? previous.modules.filter(module => Object.hasOwn(release.groups, module)) : [];
  const installed = [...new Set([...kept, ...serviceModules])].sort();
  const files = [];
  for (const name of new Set(installed.flatMap(module => release.groups[module]))) {
    const target = await checkedPath(root, `${release.target}/${name}`);
    const backup = await checkedPath(root, `${release.target}/${name}${BACKUP_SUFFIX}`);
    const bytes = await readFile(await checkedPath(source, name));
    const current = await readOptional(target);
    files.push({ target, backup, bytes, current: current && !current.equals(bytes) ? current : null });
  }
  const changed = files.filter(file => file.current);
  const unmerged = [];
  for (const file of changed) if (await readOptional(file.backup)) unmerged.push(relative(root, file.backup));
  if (unmerged.length) throw new Error(`Unmerged backup: ${unmerged.join(', ')}. Merge it into the installed file and delete it before reinstalling`);
  for (const { backup, current } of changed) await writeFile(backup, current);
  for (const { target, bytes } of files) {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  await writeFile(recordPath, `${JSON.stringify({ version: release.version, modules: installed }, null, 2)}\n`);
  const previousVersion = typeof previous.version === 'string' ? previous.version : '';
  const backups = changed.map(file => relative(root, file.backup));
  const scaffolds = installDs ? [await installDsScaffold(root)] : [];
  return { root: release.target, version: release.version, previousVersion, modules: installed, backups, scaffolds };
}

export async function runCli(args = process.argv.slice(2)) {
  let project, modules;
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    const value = args[++index];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
    if (flag === '--project') project = value;
    else if (flag === '--modules') modules = value.split(',');
    else throw new Error(`Unknown option: ${flag}`);
  }
  if (!project) throw new Error('Usage: install.mjs --project <directory> [--modules <comma-separated names>]');
  const result = await installPackage(project, modules);
  const version = result.previousVersion && result.previousVersion !== result.version ? `${result.previousVersion} -> ${result.version}` : result.version;
  if (result.modules.length) console.log(`[skill] ${result.root}: ${result.modules.join(', ')} (${version})`);
  for (const scaffold of result.scaffolds) console.log(`[skill] ${scaffold.target}/: ${scaffold.status}`);
  for (const backup of result.backups) console.log(`[skill] BACKUP ${backup}`);
  if (result.backups.length) console.log('[skill] Changed files were replaced. Re-apply project changes from each backup, then delete it.');
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli().catch(error => { console.error(error.message); process.exitCode = 1; });
}
