import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConfigFromFile } from 'vite';
import { createLanConfig, privateIPv4Addresses } from '../tools/lan-config.mjs';

const ipv4 = (address, extra = {}) => ({ address, family: 'IPv4', internal: false, ...extra });

test('只筛选非内部 RFC1918 IPv4，支持多个网卡、去重与数字 family', () => {
  assert.deepEqual(privateIPv4Addresses({
    ethernet: [ipv4('10.0.0.1'), ipv4('172.16.0.1'), ipv4('172.31.255.254')],
    wifi: [ipv4('192.168.1.7', { family: 4 }), ipv4('10.0.0.1')],
    ignored: [ipv4('127.0.0.1'), ipv4('169.254.1.1'), ipv4('8.8.8.8'),
      ipv4('172.15.255.255'), ipv4('172.32.0.1'), ipv4('192.169.1.1'),
      ipv4('10.0.0.2', { internal: true }), ipv4('fd00::1', { family: 'IPv6' }),
      ipv4('10.0.0.256'), ipv4('10.0.1'), ipv4('10.0.a.1')],
    unavailable: undefined,
  }), ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.7']);
});

test('精确合并当前私有 IP、localhost 默认和用户名单，用户配置不被覆盖', () => {
  const config = createLanConfig({ wifi: [ipv4('192.168.2.8'), ipv4('10.1.2.3')] },
    ' https://game.example:8443, http://localhost:5174, ,http://192.168.2.8:5174');
  assert.deepEqual(config.phoneUrls, ['http://192.168.2.8:5174', 'http://10.1.2.3:5174']);
  assert.deepEqual(config.origins.split(','), [
    'http://127.0.0.1:5174', 'http://localhost:5174', 'https://game.example:8443',
    'http://192.168.2.8:5174', 'http://10.1.2.3:5174',
  ]);
  assert.ok(!config.origins.includes('*'));
});

test('无私有 IPv4 时保留默认和用户名单，不伪造手机 URL', () => {
  assert.deepEqual(createLanConfig({}, 'http://localhost:6000'), {
    phoneUrls: [],
    origins: 'http://127.0.0.1:5174,http://localhost:5174,http://localhost:6000',
  });
});

test('拒绝通配符、路径与非精确 Origin', () => {
  for (const origin of ['*', 'http://*.example', 'http://localhost:5174/path',
    'http://localhost:5174/', 'null', 'ws://localhost:5174', 'http://user:pass@localhost:5174']) {
    assert.throws(() => createLanConfig({}, origin), /精确/);
  }
});

test('每次根据传入网卡快照重算名单，不保留旧 IP', () => {
  const before = createLanConfig({ wifi: [ipv4('192.168.1.2')] });
  const after = createLanConfig({ wifi: [ipv4('192.168.1.3')] });
  assert.ok(before.origins.includes('http://192.168.1.2:5174'));
  assert.ok(!after.origins.includes('http://192.168.1.2:5174'));
  assert.ok(after.origins.includes('http://192.168.1.3:5174'));
});

test('显式 LAN scripts 与 DS 子进程环境接线，默认模式仍回环', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['dev:lan'], 'node tools/start.mjs dev:lan');
  assert.equal(pkg.scripts['server:lan'], 'node tools/start.mjs server:lan');
  const start = readFileSync(new URL('../tools/start.mjs', import.meta.url), 'utf8');
  assert.match(start, /dev: \[.*'--host', '127\.0\.0\.1'\]/);
  assert.match(start, /'dev:lan': \[.*'--host', '0\.0\.0\.0'\]/);
  assert.match(start, /createLanConfig\(networkInterfaces\(\)/);
  assert.match(start, /env\.COLYSEUS_ORIGINS = lan\.origins/);
  assert.match(start, /spawn\(process\.execPath, modes\[mode\], \{ cwd: root, stdio: 'inherit', env \}\)/);
  assert.match(start, /未发现非回环私有 IPv4/);
});

test('加载 Vite 配置验证回环默认与显式代理覆盖，不启动服务器', async () => {
  const previous = process.env.COLYSEUS_PROXY_TARGET;
  const configFile = new URL('../vite.config.ts', import.meta.url);
  const { fileURLToPath } = await import('node:url');
  const load = () => loadConfigFromFile({ command: 'serve', mode: 'development' }, fileURLToPath(configFile));
  try {
    delete process.env.COLYSEUS_PROXY_TARGET;
    const defaults = (await load()).config;
    assert.equal(defaults.server.host, '127.0.0.1');
    assert.equal(defaults.server.port, 5174);
    assert.equal(defaults.server.strictPort, true);
    assert.equal(defaults.server.proxy['/network'].target, 'http://127.0.0.1:2567');
    assert.equal(defaults.server.proxy['/network'].ws, true);
    assert.equal(defaults.server.proxy['/network'].rewrite('/network/join'), '/join');
    process.env.COLYSEUS_PROXY_TARGET = 'http://127.0.0.1:3001';
    assert.equal((await load()).config.server.proxy['/network'].target, 'http://127.0.0.1:3001');
  } finally {
    if (previous === undefined) delete process.env.COLYSEUS_PROXY_TARGET;
    else process.env.COLYSEUS_PROXY_TARGET = previous;
  }
});
