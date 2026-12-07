import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as THREE from 'three';

function compile(file, require) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require });
  return exports;
}
const spacing = compile('../src/game/boardSpacing.ts', () => THREE);
const { BoardController } = compile('../src/game/boardController.ts', name => ({
  three: THREE, './boardSpacing': spacing,
  './diceJumpAnimation': { DICE_JUMP_BLEND: { exit: .16 } },
  './sound': { sound: { boardDiceJump() {}, boardDicePop() {}, cannonFire() {} } },
})[name] ?? {});

function setup() {
  const controller = Object.create(BoardController.prototype);
  const motions = [], commands = [];
  const player = { id: 0, nodeId: 0, keys: 35, hp: 30, items: [], isSideSlot: false };
  const rig = { root: new THREE.Object3D(), setCactusVisible() {}, setNukeState() {}, setHighlight() {},
    updateMotion: (...args) => motions.push(args) };
  const nodes = Array.from({ length: 16 }, (_, id) => ({ id, x: id * 2, y: 0, z: 0,
    edges: id < 15 ? [{ to: id + 1, moveType: 'walk' }] : [] }));
  Object.assign(controller, {
    onlineWalks: new Map(), onlineMotionSnapshot: null, onlineMotionScope: '',
    graph: { getNode: id => nodes[id] }, players: [player], rigs: new Map([[0, rig]]),
    standingPositions: new Map(), boardSessions: ['p'], selfSessionId: 'p', trialRoomId: 'room',
    phase: 'board_turn', boardPrepared: true, onlineFinal: null, onlineMinigame: null,
    onlineMinigameGeneration: '', authoritativeBoard: null, totalTime: 0, droppedKeys: [],
    boardVisuals: { boardGroup: { visible: true }, updatePathGuide() {}, updateVisuals() {} },
    effects: { update() {} }, updateCamera() {}, notify() { this.notifies++; }, notifies: 0,
    clearDroppedKeys() {}, placeChestVisual() {}, placeWeaponCacheVisual() {},
    commandSink: (...args) => commands.push(args), emitToast() {},
    localSession: { advance() { assert.fail('联机不得advance'); }, continue() { assert.fail('联机不得continue'); } },
  });
  let board = { order: ['p'], turnSessionId: 'p', players: { p: { nodeId: 0, keys: 35, hp: 30, items: [] } },
    trace: [0], branchOptions: [], remainingSteps: 3, phase: 'moving', map: 'pirate', generation: 1 };
  function project(patch = {}) {
    board = structuredClone({ ...board, ...patch });
    controller.authoritativeBoard = board;
    const before = JSON.stringify(board);
    controller.projectOnlineBoard();
    assert.equal(JSON.stringify(board), before);
  }
  function move(node, trace) { project({ trace, players: { p: { ...board.players.p, nodeId: node } } }); }
  function tick(n = 1) { for (let i = 0; i < n; i++) controller.update(0.05); }
  project();
  return { controller, player, rig, nodes, motions, commands, project, move, tick, get board() { return board; } };
}

test('真实投影与update：中间位置walk，重复快照不重启、不snap、不每帧notify且不结算业务', () => {
  const env = setup(); env.move(1, [0, 1]);
  const before = JSON.stringify(env.board);
  env.tick(); const x = env.rig.root.position.x;
  assert.ok(x > 0 && x < 2); assert.equal(env.motions.at(-1)[1], 'walk');
  const walk = env.controller.onlineWalks.get(0), motion = walk.motion;
  env.project(); assert.equal(env.controller.onlineWalks.get(0), walk);
  assert.equal(walk.motion, motion); assert.equal(env.rig.root.position.x, x);
  const notifications = env.controller.notifies;
  env.tick(8);
  assert.equal(env.rig.root.position.x, 2); assert.equal(env.motions.at(-1)[1], 'idle');
  assert.equal(env.controller.notifies, notifications);
  assert.equal(JSON.stringify(env.board), before); assert.equal(env.commands.length, 0);
  assert.equal(env.player.keys, 35); assert.equal(env.player.hp, 30);
  assert.notEqual(env.player.items, env.board.players.p.items);
  assert.notEqual(env.controller.standingPositions.get(0), env.rig.root.position);
});

test('连续目标及合并trace串行追赶，站位目标不会被采样污染', () => {
  const env = setup(); env.move(1, [0, 1]); env.tick(2);
  const x = env.rig.root.position.x;
  env.move(3, [0, 1, 2, 3]); assert.equal(env.rig.root.position.x, x);
  assert.equal(env.controller.standingPositions.get(0).x, 6);
  const samples = [];
  for (let i = 0; i < 24; i++) { env.tick(); samples.push(env.rig.root.position.x); }
  assert.ok(samples.some(n => n > 2 && n < 4));
  assert.ok(samples.some(n => n > 4 && n < 6));
  assert.equal(env.rig.root.position.x, 6); assert.equal(env.controller.onlineWalks.size, 0);
});

test('轮转不取消旧玩家最后一步；同回合trace回退清理并硬对齐', () => {
  const env = setup(); env.move(1, [0, 1]); env.tick();
  env.project({ turnSessionId: 'other', order: ['p', 'other'], trace: [7], phase: 'await_roll' });
  assert.ok(env.rig.root.position.x < 2); env.tick(8); assert.equal(env.rig.root.position.x, 2);
  const reset = setup(); reset.move(1, [0, 1]); reset.tick(); reset.project({ trace: [1] });
  assert.equal(reset.rig.root.position.x, 2); assert.equal(reset.controller.onlineWalks.size, 0);
});

for (const kind of ['传送/复活', '非边trace', '积压溢出']) {
  test(`${kind}不误画长距离普通步行`, () => {
    const env = setup(); env.move(1, [0, 1]); env.tick();
    const target = kind === '积压溢出' ? 12 : 9;
    const trace = kind === '传送/复活' ? [0, 1] : kind === '积压溢出' ? Array.from({ length: 13 }, (_, i) => i) : [0, 1, 9];
    env.move(target, trace);
    assert.equal(env.rig.root.position.x, target * 2); assert.equal(env.controller.onlineWalks.size, 0);
  });
}

test('已确认炮台连边播放抛物线，其余跳变仍直接对齐', () => {
  const env = setup();
  env.nodes[0].edges = [{ to: 9, moveType: 'cannon' }];
  env.move(9, [0, 9]);
  env.tick(2);
  assert.ok(env.rig.root.position.x > 0 && env.rig.root.position.x < 18);
  assert.ok(env.rig.root.position.y > 0);
  assert.equal(env.motions.at(-1)[1], 'fall');
  env.tick(12);
  assert.deepEqual(env.rig.root.position.toArray(), [18, 0, 0]);
  assert.equal(env.controller.onlineWalks.size, 0);
});

test('联机掷骰只播放和揭晓一次，第一步等掷骰动画结束再播放', () => {
  const env = setup(), reveals = [];
  env.controller.boardDice = { update() {}, clear() {}, reveal: n => reveals.push(n) };
  env.project({ phase: 'await_roll', diceValue: 0 });
  env.project({ phase: 'moving', diceValue: 3 });
  env.move(1, [0, 1]);
  env.tick(2);
  assert.equal(env.rig.root.position.x, 0);
  assert.equal(env.motions.at(-1)[1], 'diceJump');
  env.project();
  env.tick(24);
  assert.deepEqual(reveals, [3]);
  assert.equal(env.rig.root.position.x, 2);
  assert.equal(env.commands.length, 0);
});

test('真实单机stepAlongEdge仍使用原移动任务及到达屏障', () => {
  const env = setup(); const c = env.controller;
  const calls = [];
  Object.assign(c, { authoritativeBoard: null, turnStep: 'action_choice', remainingSteps: 1,
    boardWalkSpeed: 0, boardLocomotion: 'idle', boardWalkEntry: null,
    localSession: { continue() { calls.push('continue'); } },
    projectLocalSession() { calls.push('project'); }, checkPassWeaponCache() { calls.push('collect'); },
    syncLocalSession() { calls.push('sync'); }, consumeLocalTurn() { calls.push('consume'); } });
  c.stepAlongEdge(env.player, { to: 1, moveType: 'walk' });
  c.activeTask(0.05); assert.ok(env.rig.root.position.x > 0 && env.rig.root.position.x < 2);
  assert.equal(env.player.nodeId, 0); assert.equal(c.boardLocomotion, 'walk');
  for (let i = 0; i < 200 && c.activeTask; i++) c.activeTask(0.05);
  assert.equal(env.player.nodeId, 1);
  assert.deepEqual(calls, ['project', 'collect', 'sync', 'continue', 'consume']);
});

test('小游戏update及释放清除旧步行，不跨场景拖动模型', () => {
  const env = setup(); env.move(1, [0, 1]); env.tick();
  env.controller.onlineMinigame = {}; env.controller.phase = 'minigame_intro';
  env.controller.minigameEngine = { update() {}, dispose() {} };
  const x = env.rig.root.position.x; env.tick(8);
  assert.equal(env.rig.root.position.x, x); assert.equal(env.controller.onlineWalks.size, 0);
  Object.assign(env.controller, { clearPreviewModel() {}, effects: { clear() {} } });
  env.controller.dispose(); assert.equal(env.controller.disposed, true);
  assert.equal(env.controller.onlineMotionSnapshot, null);
});

test('房间/代次/地图/小游戏/终局scope变化清动画并对齐，断线clearInput后恢复不重播历史', () => {
  for (const patch of [{ lobbyRoomId: 'new' }, { trialGeneration: 2 }, { board: { map: 'wreck' } },
    { minigame: { generation: 'mini:2' } }, { final: {} }]) {
    const env = setup(); env.move(1, [0, 1]); env.tick();
    // 用真实apply入口验证scope，再隔离非本测试目标的场景装载。
    env.controller.leavingTrialRoomId = 'room';
    const room = { lobbyRoomId: 'room', trialGeneration: 1, board: env.board, players: [] };
    env.controller.onlineMotionScope = 'room:1:pirate::false';
    if (patch.lobbyRoomId) env.controller.leavingTrialRoomId = patch.lobbyRoomId;
    env.controller.applyOnlineRoom({ ...room, ...patch });
    assert.equal(env.controller.onlineWalks.size, 0); assert.equal(env.controller.onlineMotionSnapshot, null);
    env.controller.onlineFinal = null;
    env.project(); assert.equal(env.rig.root.position.x, 2);
  }
  const env = setup(); env.move(1, [0, 1]); env.tick(); env.controller.clearInput();
  assert.equal(env.rig.root.position.x, 2); env.move(3, [0, 1, 2, 3]);
  assert.equal(env.rig.root.position.x, 6); assert.equal(env.controller.onlineWalks.size, 0);
});
