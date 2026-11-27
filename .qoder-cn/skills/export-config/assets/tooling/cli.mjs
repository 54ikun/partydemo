import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exportProjectConfig } from './project.mjs';

export async function runCli(args = process.argv.slice(2)) {
  if ((args[0] ?? 'export-config') !== 'export-config') throw new Error('Usage: cli.mjs export-config [--project <directory>] [--check]');
  let project = process.cwd(), check = false;
  for (let index = 1; index < args.length; index++) {
    if (args[index] === '--check') check = true;
    else if (args[index] === '--project' && args[index + 1] && !args[index + 1].startsWith('--')) project = args[++index];
    else throw new Error(`Invalid export-config option: ${args[index]}`);
  }
  const result = await exportProjectConfig(resolve(project), { check, onWarn: message => console.warn(`[LightGame config] ${message}`) });
  console.log(`[LightGame] ${result.entries.length} controls ${result.changed ? 'exported' : 'unchanged'}`);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli().catch(error => { console.error(`[LightGame config] ${error.message}`); process.exitCode = 1; });
}
