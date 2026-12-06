import { existsSync, readdirSync } from 'node:fs';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { homedir, networkInterfaces } from 'node:os';
import { createLanConfig } from './lan-config.mjs';
import { join, delimiter } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  const versionsDirectory = join(homedir(), '.workbuddy', 'binaries', 'node', 'versions');
  let candidates = [];
  try {
    candidates = readdirSync(versionsDirectory).filter(name => /^\d+\.\d+\.\d+(?:-|$)/.test(name))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  } catch { /* Optional bundled runtime directory may not exist. */ }
  let bundledNode;
  let bundledDirectory;
  for (const name of candidates) {
    const directory = join(versionsDirectory, name);
    const executable = join(directory, process.platform === 'win32' ? 'node.exe' : 'node');
    if (!existsSync(executable) || executable === process.execPath) continue;
    const probe = spawnSync(executable, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    const version = /^v(\d+)\.(\d+)\./.exec(probe.stdout?.trim() || '');
    if (probe.status === 0 && version && (Number(version[1]) > 22 || (Number(version[1]) === 22 && Number(version[2]) >= 12))) {
      bundledNode = executable;
      bundledDirectory = directory;
      break;
    }
  }
  if (bundledNode && !process.env.PARTY_NODE_REEXEC) {
    console.log('Switching from Node ' + process.versions.node + ' to the installed compatible runtime: ' + bundledNode);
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
  'dev:lan': [fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)), '--host', '0.0.0.0'],
  'server:lan': [fileURLToPath(new URL('../ds/standalone.mjs', import.meta.url))],
};
if (!Object.hasOwn(modes, mode)) {
  console.error('Unknown start mode: ' + mode);
  process.exit(1);
}
const env = { ...process.env };
if (mode === 'dev:lan' || mode === 'server:lan') {
  let lan;
  try {
    lan = createLanConfig(networkInterfaces(), mode === 'server:lan' ? env.COLYSEUS_ORIGINS : '');
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  if (!lan.phoneUrls.length) {
    console.warn('未发现非回环私有 IPv4（10/8、172.16/12、192.168/16），无法提供手机 URL。请连接局域网后重启。');
  } else {
    console.log('手机访问 URL（请选择手机可达的同一局域网网卡）：');
    for (const url of lan.phoneUrls) console.log(`  ${url}`);
  }
  console.log('网卡 IP 变化后，请重启 dev:lan 和 server:lan。不会自动启动另一服务或修改防火墙；请勿配置公网转发。');
  if (mode === 'server:lan') {
    env.COLYSEUS_ORIGINS = lan.origins;
    console.log(`DS 仍仅监听 127.0.0.1；COLYSEUS_ORIGINS=${env.COLYSEUS_ORIGINS}`);
  } else {
    console.log(`Vite 显式监听 0.0.0.0:5174；/network 代理目标：${env.COLYSEUS_PROXY_TARGET || 'http://127.0.0.1:2567'}`);
    console.log('联机需要在另一终端运行 npm run server:lan（Origins 由该终端传给 DS）。');
  }
}
const server = spawn(process.execPath, modes[mode], { cwd: root, stdio: 'inherit', env });
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.on('exit', code => { process.exitCode = code || 0; });
process.on('SIGINT', () => server.kill('SIGINT'));
process.on('SIGTERM', () => server.kill('SIGTERM'));
