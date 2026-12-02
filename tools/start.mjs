import { existsSync } from 'node:fs';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join, delimiter } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  const bundledDirectory = join(homedir(), '.workbuddy', 'binaries', 'node', 'versions', '22.22.2-6');
  const bundledNode = join(bundledDirectory, process.platform === 'win32' ? 'node.exe' : 'node');
  if (existsSync(bundledNode) && process.execPath !== bundledNode && !process.env.PARTY_NODE_REEXEC) {
    console.log('Switching from Node ' + process.versions.node + ' to the installed Node 22 runtime.');
    const result = spawnSync(bundledNode, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
      cwd: root, stdio: 'inherit',
      env: { ...process.env, PARTY_NODE_REEXEC: '1', PATH: bundledDirectory + delimiter + (process.env.PATH || '') },
    });
    if (result.error) console.error(result.error.message);
    process.exit(result.status ?? 1);
  }
  console.error('This project requires Node.js 22.12 or newer. Current: ' + process.versions.node + '. Install a compatible runtime and reopen the terminal.');
  process.exit(1);
}
if (!existsSync(new URL('../node_modules/vite/bin/vite.js', import.meta.url))) {
  console.log('Installing locked dependencies...');
  let result;
  // npm_execpath is available when invoked through npm start.
  if (process.env.npm_execpath) {
    result = spawnSync(process.execPath, [process.env.npm_execpath, 'ci'], { cwd: root, stdio: 'inherit' });
  } else {
    result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  }
  if (result.status !== 0) process.exit(result.status || 1);
}
const mode = process.argv[2] || 'open';
const modes = {
  open: [fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)), '--host', '127.0.0.1', '--open'],
  dev: [fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)), '--host', '127.0.0.1'],
  server: [fileURLToPath(new URL('../ds/standalone.mjs', import.meta.url))],
};
if (!Object.hasOwn(modes, mode)) {
  console.error('Unknown start mode: ' + mode);
  process.exit(1);
}
const server = spawn(process.execPath, modes[mode], { cwd: root, stdio: 'inherit' });
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.on('exit', code => { process.exitCode = code || 0; });
process.on('SIGINT', () => server.kill('SIGINT'));
process.on('SIGTERM', () => server.kill('SIGTERM'));
