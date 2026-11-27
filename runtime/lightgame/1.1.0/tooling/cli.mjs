import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyRuntime } from './project.mjs';

export async function runCli(args = process.argv.slice(2)) {
  const command = args[0] ?? 'verify';
  if (command !== 'verify' || (args.length > 1 && (args.length !== 3 || args[1] !== '--project' || !args[2] || args[2].startsWith('--')))) {
    throw new Error('Usage: cli.mjs verify [--project <directory>]. Configuration export is provided by the export-config skill.');
  }
  const { release } = await verifyRuntime(resolve(args[2] ?? process.cwd()));
  console.log(`[LightGame] runtime ${release.version} verified`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli().catch(error => { console.error(`[LightGame] ${error.message}`); process.exitCode = 1; });
}
