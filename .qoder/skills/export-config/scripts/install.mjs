import { readFile, lstat, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const pair = name => [`${name}.mjs`, `${name}.d.mts`];
const release = {
  version: '1.1.0',
  target: 'scripts/skill-modules/export-config',
  defaults: ['config'],
  groups: {
    config: [...pair('config'), ...pair('project'), ...pair('vite'), 'cli.mjs'],
  },
};
const assets = resolve(dirname(fileURLToPath(import.meta.url)), '../assets/tooling');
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

async function readRecord(path) {
  try {
    const record = JSON.parse(await readFile(path, 'utf8'));
    return record && typeof record === 'object' ? record : {};
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

export async function installPackage(project, modules, source = assets) {
  const root = resolve(project);
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Project root must be a real directory');
  await readFile(await checkedPath(root, 'package.json'));
  const selected = modules ?? release.defaults;
  if (!Array.isArray(selected) || !selected.length) throw new Error('Select at least one module');
  for (const module of selected) {
    if (!Object.hasOwn(release.groups, module)) throw new Error(`Unknown module: ${module}`);
  }
  const recordPath = await checkedPath(root, `${release.target}/installed.json`);
  const previous = await readRecord(recordPath);
  const kept = Array.isArray(previous.modules) ? previous.modules.filter(module => Object.hasOwn(release.groups, module)) : [];
  const installed = [...new Set([...kept, ...selected])].sort();
  const files = new Map();
  for (const name of new Set(installed.flatMap(module => release.groups[module]))) {
    files.set(await checkedPath(root, `${release.target}/${name}`), await readFile(await checkedPath(source, name)));
  }
  for (const [target, bytes] of files) {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  await writeFile(recordPath, `${JSON.stringify({ version: release.version, modules: installed }, null, 2)}\n`);
  const previousVersion = typeof previous.version === 'string' ? previous.version : '';
  return { root: release.target, version: release.version, previousVersion, modules: installed };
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
  console.log(`[skill] ${result.root}: ${result.modules.join(', ')} (${version})`);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli().catch(error => { console.error(error.message); process.exitCode = 1; });
}
