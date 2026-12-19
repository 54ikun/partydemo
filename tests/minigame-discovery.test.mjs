import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { build, createServer } from 'vite';
import { discoverMinigames } from '../src/domain/minigame-discovery.mjs';
import { supportsPlayers } from '../src/domain/minigame-manifest.mjs';
import { createMinigameRuntime, MINIGAME_STEP } from '../src/domain/minigame-simulation.mjs';
import { createMinigameCoordinator } from '../src/domain/network-minigame.mjs';
import { minigameCatalogPlugin } from '../tools/minigame-catalog.mjs';
import { fixtureManifest } from './fixtures/minigame.mjs';

test('正式插件：双端人数、轮换、时长、输入布局和带种子的初始状态一致', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const client = await vite.ssrLoadModule('/src/minigames/registry.ts');
  const { entries } = await discoverMinigames();
  const manifests = entries.map(e => e.manifest);
  assert.deepEqual(client.listPracticeGames(), manifests);
  for (const id of ['cannon_circle', 'breaking_blocks', 'crystal_collect']) {
    assert.equal(manifests.some(m => m.id === id), false);
    assert.equal(client.getMinigameManifest(id), null);
  }
  await client.preloadMinigames(manifests.map(m => m.id));
  for (let count = 1; count <= 9; count++) {
    const pool = manifests.filter(m => supportsPlayers(m, count));
    assert.deepEqual(client.listMinigames(count, 'shared'), pool);
    assert.deepEqual(client.listMinigames(count), pool);
  }
  const coordinator = createMinigameCoordinator({ now: () => 0, random: () => .5, loadingMs: 500 });
  const roster = [{ slot: 0, sessionId: 'a' }, { slot: 1, sessionId: 'b' }];
  for (const [i, { id, durationSec }] of manifests.filter(m => supportsPlayers(m, roster.length)).entries()) {
    assert.equal(typeof client.getLoadedMinigame(id), 'function');
    const rules = client.getLoadedSimulation(id);
    assert.equal(typeof rules.stepMinigame, 'function');
    assert.ok(coordinator.begin({ generation: 1, round: i + 2 }, roster));
    assert.equal(coordinator.state.simulation.id, id);
    assert.equal(coordinator.state.simulation.durationSec, durationSec);
    const local = rules.createMinigame({ id, seed: coordinator.state.seed, durationSec, players: [{ id: 0 }, { id: 1 }] });
    assert.deepEqual(local, coordinator.state.simulation);
    coordinator.reset();
  }
});

test('单人练习：每个启用的共享插件都能由一名真人独立开局并结算', async t => {
  const { entries } = await discoverMinigames();
  for (const { manifest: { id, durationSec }, simulation } of entries) {
    await t.test(id, () => {
      const runtime = createMinigameRuntime({
        id, durationSec, players: [{ id: 0 }], practice: true, seed: 17,
      }, simulation);
      const idle = new Map();
      const { state } = runtime;
      for (let i = 0; i < Math.ceil(durationSec / MINIGAME_STEP) && !state.ended; i++) {
        runtime.advance(MINIGAME_STEP, idle);
      }
      assert.ok(state.ended && state.tick > 1, '练习不能开局即结束或超时不结算');
      assert.deepEqual(state.standings.map(row => row.playerId), [0]);
      assert.equal(runtime.advance(MINIGAME_STEP, idle), 0);
    });
  }
});

test('隔离目录：客户端构建与 Node 同源、同序，故障插件隔离，旧插件仅单机', async t => {
  const root = await mkdtemp(join(tmpdir(), 'party-minigame-discovery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plugins = join(root, 'src/minigames/plugins');
  await mkdir(plugins, { recursive: true });
  await mkdir(join(root, 'src/domain'));
  const registry = join(root, 'src/minigames/registry.ts');
  await copyFile(new URL('../src/minigames/registry.ts', import.meta.url), registry);
  await copyFile(new URL('../src/domain/minigame-manifest.mjs', import.meta.url), join(root,'src/domain/minigame-manifest.mjs'));
  const base = fixtureManifest;
  const sim = 'export function createMinigame(){} export function stepMinigame(){}';
  // The Node scanner must not evaluate this client-only module.
  const view = 'export default function createSession(){}; if(typeof window==="undefined")throw new Error("client only");';
  async function fixture(folder, patch = {}, simulation = sim, session = view) {
    const dir = join(plugins, folder);
    await mkdir(dir);
    const manifest = { ...base, id: folder, ...patch };
    await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
    if (simulation !== null) await writeFile(join(dir, 'simulation.mjs'), simulation);
    if (session !== null) await writeFile(join(dir, 'session.ts'), session);
  }
  const practice = { goal: '练习一局', rules: '时间到结束' };
  await fixture('new_game', { order: 5, practice }, sim, 'export default () => ({});');
  await fixture('only_four', { minPlayers: 4, maxPlayers: 4, practice });
  await fixture('all_players');
  await fixture('bad_id', { id: 'not-valid' });
  await fixture('duplicate', { id: 'new_game' });
  await fixture('bad_time', { durationSec: 0 });
  await fixture('bad_count', { minPlayers: 5, maxPlayers: 3 });
  await fixture('bad_layout', { inputLayout: 'unknown' });
  await fixture('no_view', {}, sim, null);
  await fixture('no_sim', {}, null);
  await fixture('bad_exports', {}, 'export default {};');
  await fixture('broken', {}, 'throw new Error("broken simulation");');
  await fixture('disabled', { enabled: false, practice }, 'throw new Error("disabled simulation");');
  await writeFile(join(plugins,'disabled','manifest.ts'), 'export default ' + JSON.stringify({ ...base, id:'disabled' }));
  const legacy = join(plugins, 'old_client');
  await mkdir(legacy);
  await writeFile(join(legacy,'manifest.ts'), 'export default ' + JSON.stringify({ ...base, id:'old_client', order: 100 }));
  await writeFile(join(legacy,'session.ts'), 'export default () => ({});');

  const issues = [];
  const { entries } = await discoverMinigames(plugins, message => issues.push(message));
  const diagnostics = issues.join('\n');
  for (const problem of ['id 重复','目录名与 id 不匹配','id 格式无效','durationSec','人数','inputLayout',
    '缺少 session.ts','缺少 simulation.mjs','必须导出','broken simulation','仅限单机','忽略旧版']) assert.ok(diagnostics.includes(problem), problem);
  assert.doesNotMatch(diagnostics, /disabled simulation|client only/);
  assert.deepEqual(entries.map(e=>e.manifest.id), ['new_game','all_players','only_four']);

  // Build just the registry, not the game. The fixture and all output are outside the project.
  await build({
    root, configFile: false, plugins: [minigameCatalogPlugin()], logLevel: 'silent',
    build: {
      lib: { entry: registry, formats:['es'], fileName: () => 'registry.mjs' },
      rollupOptions: { output: { chunkFileNames: '[name]-[hash].mjs' } },
    },
  });
  const client = await import(pathToFileURL(join(root,'dist/registry.mjs')).href);
  // all_players 没有专属练习文案，only_four 正式局限定四人，两者都应可选。
  assert.deepEqual(client.listPracticeGames().map(m => m.id), ['new_game', 'all_players', 'only_four']);
  assert.deepEqual(client.listMinigames(1), []);
  assert.equal(client.practiceCover('new_game'), undefined);
  for (const count of [2,4,8]) {
    const ids = entries.filter(e=>supportsPlayers(e.manifest,count)).map(e=>e.manifest.id);
    assert.deepEqual(ids, count === 4 ? ['new_game','all_players','only_four'] : ['new_game','all_players']);
    assert.deepEqual(client.listMinigames(count,'shared').map(m=>m.id), ids);
    assert.deepEqual(client.listMinigames(count).map(m=>m.id), [...ids, 'old_client']);
  }
  await client.preloadMinigames(['new_game']);
  assert.equal(typeof client.getLoadedMinigame('new_game'), 'function');
  assert.equal(client.getLoadedMinigame('only_four'), null);
});
