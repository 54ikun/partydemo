import { readFile, lstat } from 'node:fs/promises';
import { resolve, relative, isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';

export function projectPath(root, path) {
  const target = resolve(root, path);
  const rel = relative(resolve(root), target);
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel)) {
    throw new Error(`Path escapes project: ${path}`);
  }
  return target;
}

export async function readProjectManifest(projectRoot) {
  const root = resolve(projectRoot);
  const manifest = JSON.parse(await readFile(join(root, 'game-runtime.json'), 'utf8'));
  if (typeof manifest.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(manifest.version)
      || typeof manifest.root !== 'string' || !manifest.root.startsWith('runtime/') || isAbsolute(manifest.root)) {
    throw new Error('game-runtime.json requires a fixed version and relative root under runtime/');
  }
  projectPath(root, manifest.root);
  return { version: manifest.version, root: manifest.root, cli: manifest.cli ?? 'tooling/cli.mjs', projectRoot: root };
}

export async function verifyRuntime(projectRoot) {
  const manifest = await readProjectManifest(projectRoot);
  const sdkRoot = projectPath(manifest.projectRoot, manifest.root);
  const release = JSON.parse(await readFile(join(sdkRoot, 'release.json'), 'utf8'));
  if (release.version !== manifest.version || !release.files || typeof release.files !== 'object'
      || Array.isArray(release.files) || !Object.keys(release.files).length) {
    throw new Error('Runtime release does not match game-runtime.json');
  }
  for (const [name, expected] of Object.entries(release.files)) {
    if (name === 'release.json' || name.split('/').some(part => !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(part))) {
      throw new Error(`Invalid runtime filename: ${name}`);
    }
    let path = manifest.projectRoot;
    const parts = [...manifest.root.split('/'), ...name.split('/')];
    for (const [index, part] of parts.entries()) {
      path = join(path, part);
      const info = await lstat(path);
      if (info.isSymbolicLink() || (index === parts.length - 1 ? !info.isFile() : !info.isDirectory())) {
        throw new Error(`Runtime must contain regular files and directories without links: ${name}`);
      }
    }
    const actual = createHash('sha256').update(await readFile(projectPath(sdkRoot, name))).digest('hex');
    if (actual !== expected) throw new Error(`Runtime ${release.version} integrity mismatch: ${name}. Restore this release or explicitly upgrade the project.`);
  }
  return { manifest, release };
}
