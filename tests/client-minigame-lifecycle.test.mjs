import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import * as manifestRules from '../src/domain/minigame-manifest.mjs';
import { COLORS, normalizeLook } from '../src/domain/lobby-rules.mjs';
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
    exports, AbortController,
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

test('单人练习只加载选择项；旧加载、重复开局和旧结算不影响重试或棋盘', async () => {
  const loaded = [];
  const { controller, starts, preload, ready } = setup({
    COLORS: ['#44ccaa'], GAME_CONFIG: { maxHp: 30 }, sound: { click() {}, chestFanfare() {} },
    listPracticeGames: () => [{ id: 'first' }, { id: 'chosen' }],
    preloadMinigames: ids => { loaded.push(...ids); return preload.promise; },
    getLoadedMinigame: () => true, withLoadDeadline: task => task,
    createMinigameSettlement: assert.fail, saveCheckpoint: assert.fail,
  });
  const boardPlayers = [{ id: 0, keys: 32 }, { id: 1, keys: 7 }];
  Object.assign(controller, {
    phase: 'title', menuView: 'practice', authoritativeBoard: null, onlineMinigame: null,
    localMinigameGeneration: 0, nextMinigameIdx: 5, players: boardPlayers, turnOrder: [1, 0],
    boardVisuals: null, rigs: new Map(), previewAnchor: {}, lobbyMatch: {},
    updateCamera() {}, prepareEnvironment() {},
  });
  Object.assign(controller.minigameEngine, { beginPlay: () => true, stopAndHide() {} });
  const profile = { name: '玩家', look: { color: 0 } };
  controller.launchPractice('first', profile);
  controller.launchPractice('first', profile);
  controller.returnToMainMenu('practice');
  controller.launchPractice('chosen', profile);
  preload.resolve(); await flush();
  assert.deepEqual(loaded, ['first', 'chosen']);
  assert.equal(starts.length, 1);
  assert.equal(starts[0][0], 'chosen');
  assert.equal(starts[0][1].length, 1);
  assert.equal(starts[0][3].practice, true);
  assert.equal(starts[0][3].durationSec, undefined);
  ready.resolve(); await flush();
  controller.beginMinigamePlay();
  controller.restartPractice(); await flush();
  starts[0][2]([]);
  assert.equal(controller.phase, 'minigame_play');
  starts[1][2]([{ playerId: 0, score: 4 }]);
  assert.equal(controller.phase, 'minigame_result');
  assert.equal(controller.practice.standings[0].score, 4);
  controller.continueAfterMinigame(); await flush();
  assert.equal(starts.length, 3);
  assert.equal(controller.phase, 'minigame_play');
  assert.equal(controller.practice.standings.length, 0);
  controller.writeCheckpoint();
  controller.returnToMainMenu();
  assert.equal(controller.getPlayers(), boardPlayers);
  assert.equal(controller.nextMinigameIdx, 5);
  assert.deepEqual(controller.turnOrder, [1, 0]);
});

test('AI 练习校验人数、复用多人玩法，重开保留队伍且不结算棋盘', async () => {
  const {controller, starts, preload, ready} = setup({
    COLORS, normalizeLook, supportsPlayers: manifestRules.supportsPlayers,
    GAME_CONFIG: {maxHp:30}, sound: {click() {}, chestFanfare() {}},
    listPracticeGames: () => [{id:'chosen',minPlayers:2,maxPlayers:8},{id:'limited',minPlayers:3,maxPlayers:4}],
    getLoadedMinigame: () => true, withLoadDeadline: task => task,
    createMinigameSettlement: assert.fail, saveCheckpoint: assert.fail,
  });
  const board = [{id:0,keys:12}];
  Object.assign(controller, {
    phase:'title', menuView:'practice', authoritativeBoard:null, onlineMinigame:null,
    localMinigameGeneration:0, nextMinigameIdx:2, players:board, turnOrder:[0],
    boardVisuals:null, rigs:new Map(), previewAnchor:{}, lobbyMatch:{},
    updateCamera() {}, prepareEnvironment() {}, emitToast() {},
  });
  Object.assign(controller.minigameEngine,{beginPlay:()=>true,stopAndHide() {}});
  const profile = {name:'练习选手',look:normalizeLook({color:6})};
  for (const count of [-1, .5, 8, NaN, 1, 4]) {
    controller.launchPractice('limited',profile,count);
    assert.equal(controller.phase,'title');
  }
  preload.resolve(); ready.resolve();
  for (const count of [1, 3, 7, 0]) {
    controller.launchPractice('chosen',profile,count); await flush();
    const [,players,finish,options] = starts.at(-1);
    assert.equal(options.practice,count===0);
    assert.equal(players.length,count+1);
    assert.equal(players[0].partyLook,profile.look);
    assert.ok(players.every((p,i)=>p.id===i && p.isHuman===(i===0)));
    assert.equal(new Set(players.map(p=>p.colorHex)).size,count+1);
    controller.beginMinigamePlay();
    const standings = [...players].reverse().map((p,i)=>({playerId:p.id,rank:i+1}));
    finish(standings);
    assert.equal(controller.practice.standings,standings);
    controller.writeCheckpoint();
    controller.continueAfterMinigame(); await flush();
    assert.equal(starts.at(-1)[1],players);
    assert.equal(controller.phase,'minigame_play');
    controller.returnToMainMenu('practice');
    assert.equal(controller.getPlayers(),board);
    assert.equal(controller.nextMinigameIdx,2);
  }
});

test('侧视镜头只在小游戏期间生效，回到棋盘后恢复原投影', () => {
  const { controller } = setup({ Vector3, OrthographicCamera });
  const camera = new PerspectiveCamera(46,16/9,.2,900);
  const original = camera.projectionMatrix.clone();
  Object.assign(controller, {
    camera, phase: 'minigame_play', camTargetPos: new Vector3(), camTargetLook: new Vector3(),
    cameraLook: new Vector3(), cameraYawOffset: 0, isOverviewCameraActive: () => false,
    rigs: new Map([[0,{root:{position:new Vector3(1,0,2)}}]]), getActivePlayer: () => ({id:0}),
  });
  controller.minigameEngine.getCameraPose = () => ({ pos: new Vector3(-25,12,-62), lookAt: new Vector3(0,0,-62), zoom: 2.45 });
  controller.updateCamera(.016);
  assert.equal(camera.zoom,2.45);
  assert.ok(!camera.projectionMatrix.equals(original));
  controller.minigameEngine.getCameraPose = () => ({ pos: new Vector3(-42,20,-59), lookAt: new Vector3(0,0,-59), orthographicHeight:14 });
  controller.updateCamera(.016);
  const parallel=controller.getRenderCamera();
  assert.ok(parallel.isOrthographicCamera);
  assert.equal(parallel.top-parallel.bottom,14);
  const projectedHeight=x=>new Vector3(x,1,-59).project(parallel).y-new Vector3(x,0,-59).project(parallel).y;
  assert.ok(Math.abs(projectedHeight(6)-projectedHeight(-6))<1e-8);
  camera.aspect = 2;
  controller.updateCamera(.016);
  assert.equal(parallel.right-parallel.left,28);
  camera.aspect = 16/9;
  controller.phase = 'board_turn';
  controller.updateCamera(.016);
  assert.equal(controller.getRenderCamera(),camera);
  assert.equal(camera.zoom,1);
  assert.ok(camera.projectionMatrix.equals(original));
  assert.deepEqual(controller.cameraLook.toArray(),[1,1.33,2]);
});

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

test('联机场地加载完成后等玩家确认准备，失败时发送 load_failed', async () => {
  for (const failure of [false, true]) {
    const env = setup();
    env.controller.projectOnlineMinigame(); env.preload.resolve(); await flush();
    if (failure) env.ready.reject(new Error('角色失败')); else env.ready.resolve();
    await flush();
    if (!failure) {
      assert.equal(env.commands.length, 0);
      env.controller.projectOnlineMinigame();
      assert.equal(env.commands.length, 0);
      env.controller.beginMinigamePlay();
    }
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
    assert.equal(controller.players[0].keys, exit ? 0 : 2);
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
