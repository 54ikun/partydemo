import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compareManifests, manifestProblem } from './minigame-manifest.mjs';

const defaultRoot = fileURLToPath(new URL('../minigames/plugins/', import.meta.url));

// Used at Vite startup/build and by the standalone server. Never import session.ts or manifest.ts here.
export async function discoverMinigames(root = defaultRoot, report = console.error) {
  const entries = [];
  const legacyFolders = [];
  const seen = new Map();
  const folders = (await readdir(root, { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name).sort();
  for (const folder of folders) {
    const dir = join(root, folder);
    const warn = message => report(`[minigames] ${folder}: ${message}`);
    try {
      const files = new Set((await readdir(dir, { withFileTypes:true })).filter(f => f.isFile()).map(f => f.name));
      if (!files.has('manifest.json')) {
        if (files.has('manifest.ts')) {
          legacyFolders.push(folder);
          warn('旧版 manifest.ts 仅限单机');
        } else warn('缺少 manifest.json');
        continue;
      }
      if (files.has('manifest.ts')) warn('已有 manifest.json，忽略旧版 manifest.ts');
      const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
      const problem = manifestProblem(manifest);
      if (problem) { warn(problem); continue; }
      const { id } = manifest;
      // A misnamed folder cannot shadow the correctly named plugin, regardless of scan order.
      if (seen.has(id)) warn(`id 重复: ${id} (${seen.get(id)}, ${folder})`);
      else seen.set(id, folder);
      if (id !== folder) { warn(`目录名与 id 不匹配: ${id}`); continue; }
      if (!manifest.enabled) continue;
      if (!files.has('session.ts')) { warn('缺少 session.ts'); continue; }
      if (!files.has('simulation.mjs')) {
        warn('缺少 simulation.mjs，不能进入共享轮换');
        continue;
      }
      const simulation = await import(pathToFileURL(join(dir, 'simulation.mjs')).href);
      if (typeof simulation.createMinigame !== 'function' || typeof simulation.stepMinigame !== 'function') {
        warn('simulation.mjs 必须导出 createMinigame 和 stepMinigame 函数');
        continue;
      }
      entries.push({ manifest, simulation });
    } catch (error) {
      warn(`加载失败: ${error.message}`);
    }
  }
  entries.sort((a,b) => compareManifests(a.manifest,b.manifest));
  return { entries, legacyFolders };
}
