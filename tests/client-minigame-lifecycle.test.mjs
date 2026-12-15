import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as manifestRules from '../src/domain/minigame-manifest.mjs';
import { createMinigameSettlement } from '../src/domain/minigame-rewards.mjs';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function setup(dependencies = {}) {
  const preload = deferred(), ready = deferred(), commands = [], starts = [];
  const exports = {};
  const source = readFileSync(new URL('../src/game/boardController.ts', import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports,
    require: () => ({ MathUtils: { degToRad: n => n * Math.PI / 180 }, preloadMinigames: () => preload.promise, ...dependencies }),
  });
  const controller = Object.create(exports.BoardController.prototype);
  const mini = { generation: '1:1', simulation: { id: 'cannon_circle' }, phase: 'loading', ready: {} };
  Object.assign(controller, {
    disposed: false, matchRequest: 1, onlineMinigame: mini, authoritativeBoard: {},
    onlineWalks: new Map(), onlineMotionSnapshot: null,
    onlineMinigameGeneration: '', onlineMinigameReady: '上次已就绪', players: [],
    boardVisuals: { boardGroup: { visible: true } },
    minigameEngine: { start: (...args) => starts.push(args), ready: () => ready.promise, update() {} },
    notify() {}, commandSink: (...args) => commands.push(args),
  });
  return { controller, preload, ready, commands, starts };
}

for (const boundary of ['释放控制器', '跨房间同名代次', '切回棋盘']) {
  test(`延迟 import 在${boundary}后返回，不启动旧小游戏`, async () => {
    const env = setup(); const { controller } = env;
    controller.projectOnlineMinigame();
    assert.equal(controller.onlineMinigameReady, '');
    if (boundary === '释放控制器') controller.disposed = true;
    else if (boundary === '跨房间同名代次') controller.matchRequest++;
    else controller.onlineMinigame = null;
    env.preload.resolve(); await flush();
    assert.equal(env.starts.length, 0); assert.equal(env.commands.length, 0);
  });
}

test('旧角色 ready 在新房间同名代次后成功或失败，均不能污染新会话', async () => {
  for (const failure of [false, true]) {
    const env = setup(); const { controller } = env;
    controller.projectOnlineMinigame(); env.preload.resolve(); await flush();
    assert.equal(env.starts.length, 1);
    controller.matchRequest++;
    controller.onlineMinigame = { ...controller.onlineMinigame };
    if (failure) env.ready.reject(new Error('旧角色失败'));
    else env.ready.resolve();
    await flush();
    assert.equal(controller.onlineMinigameReady, ''); assert.equal(env.commands.length, 0);
  }
});

test('当前小游戏成功发送 ready，当前失败发送 load_failed', async () => {
  for (const failure of [false, true]) {
    const env = setup();
    env.controller.projectOnlineMinigame(); env.preload.resolve(); await flush();
    if (failure) env.ready.reject(new Error('角色失败')); else env.ready.resolve();
    await flush();
    assert.equal(env.commands.length, 1);
    assert.equal(env.commands[0][0], failure ? 'minigame_load_failed' : 'minigame_ready');
    assert.equal(env.commands[0][1].generation, '1:1');
  }
});

test('阶段02 单机提前开始等待 ready，加载期间退出不能重启，旧完成回调不发奖', async () => {
  for (const exit of [false, true]) {
    const { controller, starts, ready } = setup({
      createMinigameSettlement,
      listMinigames: () => [{ id: 'breaking_blocks', scoring: 'survival' }], sound: { chestFanfare() {} },
    });
    let loaded = false, rewards = 0;
    Object.assign(controller, {
      authoritativeBoard: null, preset: { id: 'quick' }, localMinigameGeneration: 0, nextMinigameIdx: 0,
      players: [0, 1].map(id => ({ id, keys: 0, items: [] })),
      handleMinigameComplete() { rewards++; },
    });
    controller.minigameEngine.beginPlay = () => loaded;
    const intro = controller.enterMinigameIntro();
    controller.beginMinigamePlay();
    assert.equal(controller.phase, 'minigame_intro');
    if (exit) { controller.matchRequest++; controller.phase = 'title'; }
    loaded = true;
    ready.resolve(); await intro;
    assert.equal(controller.phase, exit ? 'title' : 'minigame_play');
    assert.equal(controller.activeTask, null);
    const standings = [0, 1].map(playerId => ({ playerId, rank: 1, survivedSec: 1, eliminated: false }));
    starts[0][2](standings);
    starts[0][2](standings);
    assert.equal(rewards, exit ? 0 : 1);
    assert.equal(controller.players[0].keys, exit ? 0 : 15);
  }
});

test('权威道具同 serial 重投影只反馈一次，新 serial 再反馈且不改权威数据', () => {
  const { controller } = setup({ITEMS_CATALOG:{health_kit:{name:'急救包'}}});
  const player = { id: 0, nodeId: 0, items: [] };
  const board = { order: ['p'], turnSessionId: 'p', players: { p: { nodeId: 0, keys: 35 } },
    trace: [], branchOptions: [], lastItem: { playerId: 'p', item: 'health_kit', serial: 1, from:0, to:0, route:[] } };
  let effects = 0;
  Object.assign(controller, { authoritativeBoard: board, onlineFinal: null, boardSessions: ['p'], players: [player],
    rigs: new Map(), trialRoomId: 'room', droppedKeys: [],
    boardVisuals: { updatePathGuide() {} }, nodePosition: n=>n, effects: { use() { effects++; } },
    placeWeaponCacheVisual() {}, placeChestVisual() {}, clearDroppedKeys() {},
    rebuildStandingPositions() {}, syncAllPlayerPositionsImmediate() {}, getSlotWorldPos() {} });
  const before = JSON.stringify(board);
  controller.projectOnlineBoard(); controller.projectOnlineBoard();
  assert.equal(effects, 1); assert.equal(JSON.stringify(board), before);
  board.lastItem.serial++;
  controller.projectOnlineBoard(); assert.equal(effects, 2);
});

test('服务端取消地图准备仅清理本地并返回联机大厅，不发送取消或离房', () => {
  const { controller, commands } = setup({ sound: { click() {} } });
  let aborted = 0, discarded = 0, stopped = 0, left = 0;
  Object.assign(controller, { preparingGeneration: 7, preparedGeneration: 0, preparationReadySent: false,
    phase: 'loading', boardPrepared: false, boardDice: null, rigs: new Map(), previewAnchor: { visible: true },
    loadAbort: { abort() { aborted++; } }, discardUnpreparedBoard() { discarded++; },
    minigameEngine: { stopAndHide() { stopped++; } },
    boardVisuals: null, onLeaveBoardTrial() { left++; }, setMenuView(view) { this.menuView = view; } });
  controller.applyOnlineRoom(null);
  assert.equal(controller.phase, 'title'); assert.equal(controller.menuView, 'multiplayer');
  assert.equal(controller.matchRequest, 2); assert.equal(aborted, 1); assert.equal(discarded, 1);
  assert.equal(stopped, 1); assert.equal(left, 0); assert.equal(commands.length, 0);
  assert.equal(controller.onlineMinigame, null);
});

test('插件首次加载失败仅移出轮换，按权威 id 重试成功后恢复且缓存工厂', async () => {
  const exports = {};
  const source = readFileSync(new URL('../src/minigames/registry.ts', import.meta.url), 'utf8')
    .replace(/import\.meta\.glob[^;]+;/g, '{};');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, console: { error() {} },
    require: id => id === 'virtual:minigame-catalog' ? { default: [], legacyFolders: [] } : manifestRules,
  });
  let calls = 0;
  const factory = () => ({});
  exports.registerMinigame({ id: 'retry_game', durationSec: 16, scoring:'score', name:'重试', icon:'R', goal:'得分', hint:'移动' }, async () => {
    if (++calls === 1) throw new Error('网络失败');
    return factory;
  });
  await exports.preloadMinigames(['retry_game']);
  assert.equal(exports.listMinigames().length, 0);
  assert.ok(exports.getMinigameManifest('retry_game'));
  assert.equal(exports.getLoadedMinigame('retry_game'), null);
  await exports.preloadMinigames(['retry_game']);
  assert.equal(exports.listMinigames().length, 1);
  assert.equal(exports.getLoadedMinigame('retry_game'), factory);
  await exports.preloadMinigames(['retry_game']); assert.equal(calls, 2);
});
